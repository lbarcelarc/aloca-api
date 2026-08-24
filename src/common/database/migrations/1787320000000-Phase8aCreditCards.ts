import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cartão de crédito por fatura (Bloco 4a).
 *
 * ADITIVA por construção: uma coluna nullable, outra nullable e um valor
 * novo no enum de tipo de conta. Nenhuma linha existente viola o CHECK
 * novo, porque toda conta que existe hoje é de caixa e vai ter os dois
 * dias nulos — que é exatamente o que o CHECK exige delas. Não há
 * backfill a fazer nem janela em que o schema fique à frente do código.
 *
 * A ARMADILHA DO ENUM, e por que este arquivo não usa `ALTER TYPE`:
 *
 * `ALTER TYPE ... ADD VALUE` adiciona o valor, mas o Postgres NÃO permite
 * usá-lo na mesma transação em que foi adicionado. O TypeORM roda cada
 * migration dentro de uma transação, e o CHECK abaixo referencia
 * `'CREDIT_CARD'` literalmente — com `ADD VALUE`, esta migration falharia
 * no próprio momento de criar o CHECK.
 *
 * E falhar aqui não é falhar só nesta feature: `start:render` roda
 * `migration:run` no BOOT, então migration quebrada em produção é
 * indisponibilidade total do serviço, não uma rota a menos.
 *
 * A saída usada é a que o próprio TypeORM gera para enum: CRIAR um tipo
 * novo, converter a coluna com `USING`, dropar o antigo e renomear. Tipo
 * recém-criado pode ser usado na mesma transação — a restrição vale só
 * para valor acrescentado a tipo que já existia. Fica tudo atômico:
 * ou a migration inteira entra, ou nada entra.
 */
export class Phase8aCreditCards1787320000000 implements MigrationInterface {
  name = 'Phase8aCreditCards1787320000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."accounts_type_enum_new" AS ENUM('CHECKING', 'SAVINGS', 'CASH', 'CREDIT_CARD')`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" ALTER COLUMN "type" TYPE "public"."accounts_type_enum_new" USING "type"::text::"public"."accounts_type_enum_new"`,
    );
    await queryRunner.query(`DROP TYPE "public"."accounts_type_enum"`);
    await queryRunner.query(
      `ALTER TYPE "public"."accounts_type_enum_new" RENAME TO "accounts_type_enum"`,
    );

    await queryRunner.query(`ALTER TABLE "accounts" ADD "closingDay" integer`);
    await queryRunner.query(`ALTER TABLE "accounts" ADD "dueDay" integer`);

    // Os dois sentidos, e o segundo importa tanto quanto o primeiro:
    // cartão SEM os dias não sabe em qual fatura uma compra cai, e conta
    // de caixa COM os dias tem um campo mentindo que ela tem fatura.
    // Mesma escolha do chk_transactions_transfer_shape: a forma do
    // registro é garantida pelo banco, não pela disciplina do service.
    await queryRunner.query(
      `ALTER TABLE "accounts" ADD CONSTRAINT "chk_accounts_credit_card_shape" CHECK (
         CASE WHEN "type" = 'CREDIT_CARD' THEN
           "closingDay" IS NOT NULL
           AND "dueDay" IS NOT NULL
           AND "closingDay" BETWEEN 1 AND 31
           AND "dueDay" BETWEEN 1 AND 31
         ELSE
           "closingDay" IS NULL AND "dueDay" IS NULL
         END
       )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "accounts" DROP CONSTRAINT "chk_accounts_credit_card_shape"`,
    );

    // Cartão vira conta de caixa não faz sentido: o `down` recusa se
    // houver cartão, em vez de converter em silêncio uma dívida em saldo.
    // Reverter é operação de desenvolvimento, e desenvolvimento com dado
    // de cartão dentro precisa decidir o que fazer com ele.
    await queryRunner.query(
      `DO $$ BEGIN
         IF EXISTS (SELECT 1 FROM "accounts" WHERE "type" = 'CREDIT_CARD') THEN
           RAISE EXCEPTION 'Existe conta CREDIT_CARD: reverter transformaria dívida de fatura em saldo de caixa. Apague ou converta os cartões antes de reverter.';
         END IF;
       END $$`,
    );

    await queryRunner.query(`ALTER TABLE "accounts" DROP COLUMN "dueDay"`);
    await queryRunner.query(`ALTER TABLE "accounts" DROP COLUMN "closingDay"`);

    await queryRunner.query(
      `CREATE TYPE "public"."accounts_type_enum_old" AS ENUM('CHECKING', 'SAVINGS', 'CASH')`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" ALTER COLUMN "type" TYPE "public"."accounts_type_enum_old" USING "type"::text::"public"."accounts_type_enum_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."accounts_type_enum"`);
    await queryRunner.query(
      `ALTER TYPE "public"."accounts_type_enum_old" RENAME TO "accounts_type_enum"`,
    );
  }
}
