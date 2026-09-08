import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Provento como entrada de caixa (Bloco 4b).
 *
 * Dividendo e JCP já existiam no ledger desde a Phase2 — o enum
 * `operations_type_enum` traz `DIVIDEND` e `JCP`, e `operations.totalAmount`
 * é gravável. O que não existia era a ponte com o caixa: `POST /operations`
 * recusava `cashAccountId` com 400, então o dinheiro chegava no banco e o
 * app não sabia.
 *
 * ---
 * O QUE ESTA MIGRATION MUDA, E POR QUE É SÓ ISTO
 *
 * O ramo ELSE do `chk_transactions_transfer_shape` exigia
 * `"operationId" IS NULL`. Medido contra Postgres 16 antes de escrever
 * uma linha de código: uma `INCOME` com `operationId` era RECUSADA pelo
 * banco, com e sem categoria. Provento vinculado à operação era
 * impossível — não improvável.
 *
 * O ramo passa a admitir DUAS formas de linha não-transferência:
 *
 *   1. receita/despesa comum  -> `operationId` nulo, snapshot de categoria
 *                                preenchido (exatamente como antes);
 *   2. provento vinculado     -> `operationId` não nulo, `type = 'INCOME'`,
 *                                sem categoria e sem snapshot.
 *
 * `EXPENSE` com `operationId` segue IMPOSSÍVEL: não há evento de ledger
 * que tire dinheiro do caixa e não seja compra — e compra já é `TRANSFER`.
 *
 * ---
 * POR QUE `INCOME`, E NÃO `TRANSFER` COMO NA PONTE DO BLOCO 3c
 *
 * A forma `TRANSFER` + `operationId` já é aceita pelo CHECK atual, então
 * este bloco caberia sem migration nenhuma. Foi recusada.
 *
 * `TRANSFER` significa, neste projeto, o MESMO dinheiro mudando de lugar —
 * e é por isso que ela fica fora de todo total de receita e despesa. O
 * provento não é isso: `getCurrentTotal` soma posições e renda fixa e
 * NUNCA `accounts`, então o caixa está fora do patrimônio e o provento
 * ATRAVESSA a fronteira da carteira, como uma venda. Dinheiro que atravessa
 * a fronteira para dentro do caixa é receita.
 *
 * Usar `TRANSFER` daria o saldo certo com o significado errado, e o
 * significado é o que a próxima feature lê: o provento nunca apareceria em
 * `income` do resumo do mês, e a tela Início não mostraria como receita o
 * dinheiro que de fato entrou.
 *
 * Sem contagem dupla: o caixa não está em `V`, então o provento sai do
 * patrimônio e entra na receita do mês — dois lados de um evento, não duas
 * contagens.
 *
 * ---
 * ADITIVA NO COMPORTAMENTO, E ISSO NÃO A TORNA INÓCUA
 *
 * Toda linha existente satisfaz o CHECK novo: o CHECK antigo exigia
 * `operationId` nulo em toda não-transferência, então nenhuma linha pode
 * estar na forma 2, e a forma 1 é literalmente o predicado de antes. A
 * API publicada continua inserindo receita e despesa com categoria e sem
 * operação, e o CHECK aprova.
 *
 * Mas `start:render` roda `migration:run` no BOOT: uma migration que falha
 * não derruba a feature nova, derruba o serviço inteiro. Por isso o
 * `up` confere ANTES de trocar a constraint e falha com a razão por
 * extenso — mesmo desenho da `Phase7aAccounts`. Falhar dizendo o que
 * encontrou é melhor que falhar dizendo "check constraint violated" no log
 * de boot, com a API fora do ar.
 *
 * O `down` RECUSA se houver provento vinculado, em vez de apagar a linha:
 * apagá-la sumiria com o crédito na conta e o saldo encolheria em
 * silêncio, que é a classe de erro que a ponte inteira existe para
 * eliminar. (O `down` do 3c apaga porque lá a coluna `operationId` some
 * junto e não há linha a preservar; aqui a coluna fica.)
 */
export class Phase15ProventoCashBridge1787400000000 implements MigrationInterface {
  name = 'Phase15ProventoCashBridge1787400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // O predicado da forma 1 é o CHECK antigo inteiro. Se alguma linha o
    // viola AGORA, a constraint atual está desligada ou foi recriada
    // errada — e trocar por outra em cima disso esconderia o problema.
    const [{ count }] = (await queryRunner.query(
      `SELECT count(*)::int AS count FROM "transactions"
        WHERE "type" <> 'TRANSFER'
          AND NOT (
            "destinationAccountId" IS NULL
            AND "operationId" IS NULL
            AND "accountId" IS NOT NULL
            AND "categoryNameSnapshot" IS NOT NULL
          )`,
    )) as [{ count: number }];

    if (count > 0) {
      throw new Error(
        `Phase15ProventoCashBridge: ${count} linha(s) de transactions não ` +
          'satisfazem o formato de receita/despesa que o CHECK atual já ' +
          'exigia (conta preenchida, sem destino, sem operação, com ' +
          'snapshot de categoria). O CHECK novo mantém esse formato ' +
          'intacto e apenas ACRESCENTA a forma do provento vinculado, ' +
          'então estas linhas continuariam inválidas depois da troca. ' +
          'Corrija-as antes de aplicar esta migration — trocar a ' +
          'constraint em cima delas esconderia o problema em vez de ' +
          'resolvê-lo.',
      );
    }

    // `IF EXISTS` pela mesma razão do `DROP TABLE IF EXISTS` da
    // Phase10AssetQuotes: esta migration roda no BOOT, e um banco em que
    // alguém rodou `synchronize` local pode não ter a constraint. Sem a
    // cláusula, o DROP derruba o serviço INTEIRO — e derruba por não achar
    // uma garantia que a própria migration vai recriar duas linhas abaixo.
    //
    // Não há mascaramento aqui: a checagem acima já rodou sobre os dados,
    // e o ADD reestabelece a garantia imediatamente. Não existe janela em
    // que a tabela fique sem CHECK e a migration dê por concluída.
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "chk_transactions_transfer_shape"`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "chk_transactions_transfer_shape" CHECK (
         CASE WHEN "type" = 'TRANSFER' THEN
           "categoryId" IS NULL
           AND "categoryNameSnapshot" IS NULL
           AND (
             (
               "operationId" IS NULL
               AND "accountId" IS NOT NULL
               AND "destinationAccountId" IS NOT NULL
               AND "destinationAccountId" <> "accountId"
             )
             OR
             (
               "operationId" IS NOT NULL
               AND ("accountId" IS NULL) <> ("destinationAccountId" IS NULL)
             )
           )
         ELSE
           "destinationAccountId" IS NULL
           AND "accountId" IS NOT NULL
           AND (
             (
               "operationId" IS NULL
               AND "categoryNameSnapshot" IS NOT NULL
             )
             OR
             (
               "operationId" IS NOT NULL
               AND "type" = 'INCOME'
               AND "categoryId" IS NULL
               AND "categoryNameSnapshot" IS NULL
             )
           )
         END
       )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      `SELECT count(*)::int AS count FROM "transactions"
        WHERE "type" = 'INCOME' AND "operationId" IS NOT NULL`,
    )) as [{ count: number }];

    if (count > 0) {
      throw new Error(
        `Reverter esta migration exigiria apagar ${count} crédito(s) de ` +
          'provento vinculados a operações do ledger, e apagá-los faria o ' +
          'saldo das contas encolher sem que nada tivesse sido gasto. ' +
          'Desfaça a ponte com o caixa desses proventos antes de reverter ' +
          '— o valor recebido continua registrado na operação.',
      );
    }

    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "chk_transactions_transfer_shape"`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "chk_transactions_transfer_shape" CHECK (
         CASE WHEN "type" = 'TRANSFER' THEN
           "categoryId" IS NULL
           AND "categoryNameSnapshot" IS NULL
           AND (
             (
               "operationId" IS NULL
               AND "accountId" IS NOT NULL
               AND "destinationAccountId" IS NOT NULL
               AND "destinationAccountId" <> "accountId"
             )
             OR
             (
               "operationId" IS NOT NULL
               AND ("accountId" IS NULL) <> ("destinationAccountId" IS NULL)
             )
           )
         ELSE
           "destinationAccountId" IS NULL
           AND "operationId" IS NULL
           AND "accountId" IS NOT NULL
           AND "categoryNameSnapshot" IS NOT NULL
         END
       )`,
    );
  }
}
