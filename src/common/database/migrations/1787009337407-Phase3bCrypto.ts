import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase3bCrypto1787009337407 implements MigrationInterface {
  name = 'Phase3bCrypto1787009337407';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."uq_tax_assessment_user_month_class_modality"`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."tax_monthly_assessments_assetclass_enum" RENAME TO "tax_monthly_assessments_assetclass_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."tax_monthly_assessments_assetclass_enum" AS ENUM('ACOES', 'CRYPTO')`,
    );
    await queryRunner.query(
      `ALTER TABLE "tax_monthly_assessments" ALTER COLUMN "assetClass" TYPE "public"."tax_monthly_assessments_assetclass_enum" USING "assetClass"::"text"::"public"."tax_monthly_assessments_assetclass_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."tax_monthly_assessments_assetclass_enum_old"`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."tax_monthly_assessments_modality_enum" RENAME TO "tax_monthly_assessments_modality_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."tax_monthly_assessments_modality_enum" AS ENUM('SWING', 'DAY', 'UNIFIED')`,
    );
    await queryRunner.query(
      `ALTER TABLE "tax_monthly_assessments" ALTER COLUMN "modality" TYPE "public"."tax_monthly_assessments_modality_enum" USING "modality"::"text"::"public"."tax_monthly_assessments_modality_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."tax_monthly_assessments_modality_enum_old"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_tax_assessment_user_month_class_modality" ON "tax_monthly_assessments" ("userId", "referenceMonth", "assetClass", "modality") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."uq_tax_assessment_user_month_class_modality"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."tax_monthly_assessments_modality_enum_old" AS ENUM('SWING', 'DAY')`,
    );
    await queryRunner.query(
      `ALTER TABLE "tax_monthly_assessments" ALTER COLUMN "modality" TYPE "public"."tax_monthly_assessments_modality_enum_old" USING "modality"::"text"::"public"."tax_monthly_assessments_modality_enum_old"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."tax_monthly_assessments_modality_enum"`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."tax_monthly_assessments_modality_enum_old" RENAME TO "tax_monthly_assessments_modality_enum"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."tax_monthly_assessments_assetclass_enum_old" AS ENUM('ACOES')`,
    );
    await queryRunner.query(
      `ALTER TABLE "tax_monthly_assessments" ALTER COLUMN "assetClass" TYPE "public"."tax_monthly_assessments_assetclass_enum_old" USING "assetClass"::"text"::"public"."tax_monthly_assessments_assetclass_enum_old"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."tax_monthly_assessments_assetclass_enum"`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."tax_monthly_assessments_assetclass_enum_old" RENAME TO "tax_monthly_assessments_assetclass_enum"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_tax_assessment_user_month_class_modality" ON "tax_monthly_assessments" ("assetClass", "modality", "referenceMonth", "userId") `,
    );
  }
}
