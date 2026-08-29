import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A composição do ponto da série, gravada JUNTO com o valor.
 *
 * ---
 * O QUE ISTO CORRIGE
 *
 * `PatrimonySnapshotPoint` devolvia `total` e `byClass` e mais nada, mas
 * `getMarketCompositionAt` faz papel sem cotação cair a CUSTO e renda fixa
 * entrar a MODELO. Uma linha MARKET de AÇÃO com metade das posições
 * cotadas era INDISTINGUÍVEL de uma inteiramente cotada — mesmo número,
 * nada acompanhando.
 *
 * O caminho vivo (`PatrimonyComposition`, no `GET /dashboard/summary`) já
 * declarava isso desde a cotação. A SÉRIE, que é justamente o que FICA,
 * era o único lugar do projeto que mostrava total de patrimônio sem dizer
 * de que ele é feito — contra a regra escrita em "Não fazer".
 *
 * `priceAsOf` fecha a terceira data que faltava. A linha tinha
 * `capturedAt` (quando foi escrita) e o corte é derivável de
 * `referenceMonth`; não tinha de que data é o PREÇO. Capturar julho no dia
 * 14 de setembro aplica o preço de 14/09 à quantidade de 31/07, e nada na
 * linha dizia isso — a deriva era função do hábito de navegação do dono e
 * invisível no dado.
 *
 * ---
 * ADITIVA, E POR QUÊ CADA ESCOLHA
 *
 * - **`varchar` + CHECK, não enum de Postgres.** Valor novo em enum
 *   existente não pode ser usado na mesma transação que o cria (a
 *   armadilha que o Bloco 4a pagou), e o DEFAULT e o CHECK usariam o tipo
 *   aqui mesmo. Migration que falha derruba o `start:render` inteiro, que
 *   é indisponibilidade total e não uma rota a menos.
 * - **DEFAULT em todas as colunas novas**, então toda linha existente já
 *   satisfaz o CHECK antes de ele ser criado. Não há janela em que a
 *   tabela viole a própria constraint.
 * - **SEM BACKFILL, e a ausência é a decisão.** `priceAsOf` NULO numa
 *   linha antiga significa "capturada antes de a procedência existir",
 *   que é a verdade. Inventar uma data seria exatamente o defeito que
 *   este campo existe para impedir. As linhas COST antigas ficam com
 *   `valuation = 'COST'`, que é o valor correto para elas — COST é COST,
 *   inclusive na renda fixa, que entra pelo principal.
 * - **Colunas em camelCase**, como o resto da tabela (`referenceMonth`,
 *   `assetClass`, `capturedAt`): o TypeORM deriva o nome da propriedade, e
 *   snake_case aqui simplesmente não mapearia.
 *
 * O `down` devolve a tabela ao estado anterior sem perder linha nenhuma —
 * o que se perde é a composição, que é derivável de novo pela captura.
 */
export class Phase11SnapshotComposition1787360000000 implements MigrationInterface {
  name = 'Phase11SnapshotComposition1787360000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        ADD COLUMN "valuation" character varying(8) NOT NULL DEFAULT 'COST',
        ADD COLUMN "pricedPositions" integer NOT NULL DEFAULT 0,
        ADD COLUMN "positionsAtCost" integer NOT NULL DEFAULT 0,
        ADD COLUMN "priceAsOf" date
    `);

    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        ADD CONSTRAINT "chk_patrimony_snapshot_valuation"
        CHECK ("valuation" IN ('MARKET', 'COST', 'MODEL', 'MISTA'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        DROP CONSTRAINT "chk_patrimony_snapshot_valuation"
    `);

    await queryRunner.query(`
      ALTER TABLE "patrimony_snapshots"
        DROP COLUMN "priceAsOf",
        DROP COLUMN "positionsAtCost",
        DROP COLUMN "pricedPositions",
        DROP COLUMN "valuation"
    `);
  }
}
