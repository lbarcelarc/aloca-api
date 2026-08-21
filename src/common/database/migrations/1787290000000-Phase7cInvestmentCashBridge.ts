import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ponte entre caixa e investimento (Bloco 3c).
 *
 * Comprar uma ação por R$ 5.000 registrava a operação no portfólio e não
 * debitava nada do caixa: o mesmo dinheiro aparecia parado na conta e
 * aplicado ao mesmo tempo.
 *
 * A transferência vinculada tem um lado FORA do universo de caixa — o
 * investimento não é conta. Em vez de inventar uma conta fantasma
 * "Investimentos" (que apareceria no consolidado como se fosse dinheiro
 * disponível), o lado de fora é representado pela AUSÊNCIA de conta mais
 * o `operationId` que diz para onde o dinheiro foi:
 *
 *     compra:  accountId = conta,  destinationAccountId = null
 *     venda:   accountId = null,   destinationAccountId = conta
 *
 * Isso exige `accountId` nullable, e o invariante não se perde: passa do
 * tipo da coluna para o CHECK, que segue exigindo conta em toda receita e
 * despesa. O `AccountBalanceService` não muda uma linha — o UNION ALL já
 * casava a perna de saída pelo `accountId` e a de entrada pelo
 * `destinationAccountId`, e um lado nulo simplesmente não casa com conta
 * nenhuma.
 *
 * O CHECK não é afrouxado, é generalizado de "os dois lados" para
 * "exatamente um destino".
 *
 * **Compatível com o código antigo**, como a Phase7bTransfers: a coluna
 * nova é nullable, `DROP NOT NULL` só afrouxa, e o ramo ELSE do CHECK é o
 * mesmo de antes. A API publicada continua inserindo receita e despesa
 * com conta e sem operação, e o CHECK aprova.
 */
export class Phase7cInvestmentCashBridge1787290000000 implements MigrationInterface {
  name = 'Phase7cInvestmentCashBridge1787290000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT "chk_transactions_transfer_shape"`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD "operationId" uuid`,
    );
    // Uma operação nunca acumula dois movimentos de caixa. Estrutural, e
    // não disciplina de service: sem isto, uma reexecução mal feita da
    // sincronização dobraria o débito de uma compra em silêncio.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_transactions_operation" ON "transactions" ("operationId") WHERE "operationId" IS NOT NULL AND "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "FK_2c3d4e5f6a7b8c9d0e1f2a3b4c5" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ALTER COLUMN "accountId" DROP NOT NULL`,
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

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT "chk_transactions_transfer_shape"`,
    );
    // Os movimentos vinculados somem: sem `operationId` eles viram
    // transferências sem destino, que o CHECK antigo recusa.
    await queryRunner.query(
      `DELETE FROM "transactions" WHERE "operationId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT "FK_2c3d4e5f6a7b8c9d0e1f2a3b4c5"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_transactions_operation"`);
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP COLUMN "operationId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ALTER COLUMN "accountId" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "chk_transactions_transfer_shape" CHECK (
         (
           "type" = 'TRANSFER'
           AND "destinationAccountId" IS NOT NULL
           AND "destinationAccountId" <> "accountId"
           AND "categoryId" IS NULL
           AND "categoryNameSnapshot" IS NULL
         )
         OR
         (
           "type" <> 'TRANSFER'
           AND "destinationAccountId" IS NULL
           AND "categoryNameSnapshot" IS NOT NULL
         )
       )`,
    );
  }
}
