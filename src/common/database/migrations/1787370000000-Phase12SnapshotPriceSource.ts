import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A PROCEDÊNCIA do preço no ponto da série — e a regra de regravação que
 * ela torna aplicável.
 *
 * ---
 * O QUE MUDOU DE CONCEITO, E POR QUE ISSO EXIGE COLUNA
 *
 * A série MARKET nasceu podendo usar só o preço de HOJE, e daí vinham
 * três regras: só o mês recém-fechado, imutável, e backfill recusado com
 * a mensagem dizendo que não era limitação temporária. Com a série
 * histórica de fechamentos (`fetchDailyCloses`, 29/08/2026), o preço de
 * uma data passada passou a ser obtível — a quantidade sempre veio do
 * ledger e a renda fixa sempre foi a modelo, então o preço da ação era o
 * ÚNICO ingrediente irreproduzível, e deixou de ser.
 *
 * MARKET passa de CAPTURÁVEL a RECONSTRUÍVEL, e as três regras perdem a
 * base ao mesmo tempo. Não é afrouxamento: a razão delas era a fonte, não
 * o conceito.
 *
 * O que fica no lugar é uma assimetria — reconstruir pode regravar,
 * capturar a preço de hoje não —, e ela só é aplicável se a linha DISSER
 * de onde veio o próprio preço. Sem a coluna, um ponto de julho gravado
 * com o preço de 14/09 é indistinguível de um gravado com o fechamento de
 * 31/07, e a regra não teria em que se apoiar. `priceAsOf` diz a DATA do
 * preço; não diz se aquela data é o corte por construção ou por acaso.
 *
 * ---
 * ADITIVA, E AS ESCOLHAS
 *
 * - **`varchar` + CHECK, não enum de Postgres**, como o `valuation` do
 *   Phase11: valor novo em enum existente não pode ser usado na mesma
 *   transação que o cria, e migration que falha derruba o `start:render`
 *   inteiro — indisponibilidade total, não uma rota a menos.
 * - **COM BACKFILL, ao contrário do Phase11, e a diferença é a que
 *   importa**: lá `priceAsOf` de uma linha antiga seria INVENTADO (não há
 *   como saber em que dia aquele preço foi lido). Aqui não há invenção:
 *   até esta migration existia UM só caminho de gravação de MARKET, o da
 *   captura a preço corrente. `CAPTURE` para as linhas MARKET existentes é
 *   um fato demonstrável, não um palpite — e precisa estar lá, porque o
 *   CHECK exige procedência em toda linha MARKET.
 * - **O CHECK amarra os DOIS sentidos**: MARKET exige procedência, COST
 *   exige a ausência dela. Um dos lados sozinho deixaria passar linha COST
 *   alegando fonte de preço, que é estado sem significado.
 * - **A ordem importa**: a coluna nasce, o backfill roda, e só então o
 *   CHECK é criado. Criá-lo antes derrubaria a própria migration em
 *   qualquer banco com série MARKET gravada.
 * - **Colunas em camelCase**, como o resto da tabela — o TypeORM deriva o
 *   nome da propriedade, e snake_case aqui não mapearia.
 *
 * ---
 * O `down` NÃO É INÓCUO, E FOI MEDIDO
 *
 * Ele devolve a tabela ao estado anterior sem perder LINHA nenhuma
 * (medido em 29/08/2026 contra Postgres 16: 4 linhas antes, 4 depois).
 * O que se perde é a procedência — e o ciclo completo é pior que perder:
 * no `up` seguinte, TODA linha MARKET volta como `CAPTURE`, inclusive as
 * que tinham sido reconstruídas da série histórica. Medido: uma linha
 * gravada como `HISTORICAL_SERIES` voltou do down/up como `CAPTURE`.
 *
 * Não é defeito do backfill, é o limite dele: depois do `down` a
 * informação não existe mais em lugar nenhum, e o `up` não tem como
 * distinguir. A consequência prática é que reverter depois de reconstruir
 * a série não devolve o estado anterior — ele passa a AFIRMAR captura
 * sobre pontos que eram reconstrução, e a saída é reconstruir de novo.
 */
export class Phase12SnapshotPriceSource1787370000000 implements MigrationInterface {
  name = 'Phase12SnapshotPriceSource1787370000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        ADD COLUMN "priceSource" character varying(20)
    `);

    // Até aqui só existia o caminho da captura a preço corrente: para as
    // linhas MARKET já gravadas, 'CAPTURE' é fato, não palpite.
    await queryRunner.query(`
      UPDATE "patrimony_snapshots"
        SET "priceSource" = 'CAPTURE'
        WHERE "basis" = 'MARKET' AND "priceSource" IS NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        ADD CONSTRAINT "chk_patrimony_snapshot_price_source"
        CHECK (
          ("basis" = 'MARKET' AND "priceSource" IS NOT NULL)
          OR ("basis" = 'COST' AND "priceSource" IS NULL)
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        DROP CONSTRAINT "chk_patrimony_snapshot_price_source"
    `);

    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        DROP COLUMN "priceSource"
    `);
  }
}
