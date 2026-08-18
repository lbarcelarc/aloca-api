import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase6bGoalsWalletSource1787186422200 implements MigrationInterface {
  name = 'Phase6bGoalsWalletSource1787186422200';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // O CHECK sai primeiro: ele referencia os valores do enum e precisa ser
    // reescrito para incluir o braço CARTEIRA.
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "ck_goals_source_coherence"`,
    );

    await queryRunner.query(`ALTER TABLE "goals" ADD "sourceWalletId" uuid`);

    // Recria o enum em vez de usar ALTER TYPE ... ADD VALUE: um valor novo
    // adicionado assim não pode ser usado na mesma transação, e a migration
    // roda em transação — o CHECK abaixo falharia.
    await queryRunner.query(
      `ALTER TYPE "public"."goals_sourcetype_enum" RENAME TO "goals_sourcetype_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."goals_sourcetype_enum" AS ENUM('PATRIMONIO_TOTAL', 'CLASSE_ATIVO', 'CUSTODIANTE', 'CARTEIRA', 'MANUAL')`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ALTER COLUMN "sourceType" TYPE "public"."goals_sourcetype_enum" USING "sourceType"::"text"::"public"."goals_sourcetype_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."goals_sourcetype_enum_old"`);

    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "FK_8f6a7b9c0d1e2f3a4b5c6d7e8f9" FOREIGN KEY ("sourceWalletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "ck_goals_source_coherence" CHECK (
        ("sourceType" = 'PATRIMONIO_TOTAL' AND "sourceAssetClass" IS NULL AND "sourceCustodianId" IS NULL AND "sourceWalletId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'CLASSE_ATIVO' AND "sourceAssetClass" IS NOT NULL AND "sourceCustodianId" IS NULL AND "sourceWalletId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'CUSTODIANTE' AND "sourceCustodianId" IS NOT NULL AND "sourceAssetClass" IS NULL AND "sourceWalletId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'CARTEIRA' AND "sourceWalletId" IS NOT NULL AND "sourceAssetClass" IS NULL AND "sourceCustodianId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'MANUAL' AND "manualAmount" IS NOT NULL AND "sourceAssetClass" IS NULL AND "sourceCustodianId" IS NULL AND "sourceWalletId" IS NULL)
      )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "ck_goals_source_coherence"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "FK_8f6a7b9c0d1e2f3a4b5c6d7e8f9"`,
    );
    // Metas com fonte CARTEIRA não existem no schema anterior.
    await queryRunner.query(
      `DELETE FROM "goals" WHERE "sourceType" = 'CARTEIRA'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."goals_sourcetype_enum" RENAME TO "goals_sourcetype_enum_new"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."goals_sourcetype_enum" AS ENUM('PATRIMONIO_TOTAL', 'CLASSE_ATIVO', 'CUSTODIANTE', 'MANUAL')`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ALTER COLUMN "sourceType" TYPE "public"."goals_sourcetype_enum" USING "sourceType"::"text"::"public"."goals_sourcetype_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."goals_sourcetype_enum_new"`);
    await queryRunner.query(`ALTER TABLE "goals" DROP COLUMN "sourceWalletId"`);
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "ck_goals_source_coherence" CHECK (
        ("sourceType" = 'PATRIMONIO_TOTAL' AND "sourceAssetClass" IS NULL AND "sourceCustodianId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'CLASSE_ATIVO' AND "sourceAssetClass" IS NOT NULL AND "sourceCustodianId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'CUSTODIANTE' AND "sourceCustodianId" IS NOT NULL AND "sourceAssetClass" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'MANUAL' AND "manualAmount" IS NOT NULL AND "sourceAssetClass" IS NULL AND "sourceCustodianId" IS NULL)
      )`,
    );
  }
}
