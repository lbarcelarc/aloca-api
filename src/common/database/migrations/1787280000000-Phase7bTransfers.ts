import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Transferência entre contas + correção de lançamento pago.
 *
 * **Compatível com o código ANTIGO**, e isso não é acidente: a coluna
 * nova é nullable, o CHECK aceita `destinationAccountId IS NULL` para
 * tudo que não é transferência, e o `DROP NOT NULL` só afrouxa. A API
 * publicada continua inserindo receita e despesa sem saber que a coluna
 * existe, e o CHECK aprova. Depois da `Phase7aAccounts` — que era o
 * contrário, e derrubou `POST /transactions` enquanto o código não subiu
 * — a compatibilidade da janela passou a ser critério de desenho da
 * migration, não sorte.
 *
 * O enum é trocado pelo caminho longo (renomeia, cria, converte, dropa)
 * em vez de `ALTER TYPE ... ADD VALUE`, por duas razões: `ADD VALUE` não
 * pode ser desfeito (não existe `DROP VALUE`), o que deixaria o `down`
 * mentindo; e ele tem restrição de uso dentro da mesma transação, e o
 * TypeORM roda migration em transação.
 *
 * `categories_type_enum` NÃO é tocado, de propósito: os dois enums sempre
 * foram tipos distintos no Postgres, e `TRANSFER` só faz sentido em
 * lançamento. Se o enum fosse compartilhado, `POST /categories` passaria
 * a aceitar uma categoria de transferência.
 */
export class Phase7bTransfers1787280000000 implements MigrationInterface {
  name = 'Phase7bTransfers1787280000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."transactions_type_enum" RENAME TO "transactions_type_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."transactions_type_enum" AS ENUM('INCOME', 'EXPENSE', 'TRANSFER')`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ALTER COLUMN "type" TYPE "public"."transactions_type_enum" USING "type"::text::"public"."transactions_type_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."transactions_type_enum_old"`);

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD "destinationAccountId" uuid`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_tx_user_destination_account" ON "transactions" ("userId", "destinationAccountId")`,
    );
    // CASCADE nas duas pontas, pela mesma razão de `accountId`: quem
    // protege o histórico é o 409 do service, e a FK só decide o cascade
    // de DELETE /users/me.
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "FK_1b2c3d4e5f6a7b8c9d0e1f2a3b4" FOREIGN KEY ("destinationAccountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    // Transferência não tem categoria, então não há nome de categoria
    // para congelar. Continua NOT NULL na prática para receita e despesa —
    // quem garante isso agora é o CHECK abaixo, não a coluna.
    await queryRunner.query(
      `ALTER TABLE "transactions" ALTER COLUMN "categoryNameSnapshot" DROP NOT NULL`,
    );

    // A FORMA da linha vira garantia estrutural, não disciplina de
    // service: transferência para si mesma, transferência com categoria,
    // transferência sem destino e despesa com destino ficam impossíveis.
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

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT "chk_transactions_transfer_shape"`,
    );
    // As transferências precisam sair antes de o enum voltar a dois
    // valores — não há para onde convertê-las.
    await queryRunner.query(
      `DELETE FROM "transactions" WHERE "type" = 'TRANSFER'`,
    );
    await queryRunner.query(
      `UPDATE "transactions" SET "categoryNameSnapshot" = '' WHERE "categoryNameSnapshot" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ALTER COLUMN "categoryNameSnapshot" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT "FK_1b2c3d4e5f6a7b8c9d0e1f2a3b4"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_tx_user_destination_account"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP COLUMN "destinationAccountId"`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."transactions_type_enum" RENAME TO "transactions_type_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."transactions_type_enum" AS ENUM('INCOME', 'EXPENSE')`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ALTER COLUMN "type" TYPE "public"."transactions_type_enum" USING "type"::text::"public"."transactions_type_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."transactions_type_enum_old"`);
  }
}
