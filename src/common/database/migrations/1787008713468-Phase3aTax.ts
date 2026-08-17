import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase3aTax1787008713468 implements MigrationInterface {
  name = 'Phase3aTax1787008713468';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."tax_monthly_assessments_assetclass_enum" AS ENUM('ACOES')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."tax_monthly_assessments_modality_enum" AS ENUM('SWING', 'DAY')`,
    );
    await queryRunner.query(
      `CREATE TABLE "tax_monthly_assessments" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "referenceMonth" date NOT NULL, "assetClass" "public"."tax_monthly_assessments_assetclass_enum" NOT NULL, "modality" "public"."tax_monthly_assessments_modality_enum" NOT NULL, "totalSold" numeric(18,2) NOT NULL, "grossResult" numeric(18,2) NOT NULL, "isExempt" boolean NOT NULL DEFAULT false, "lossCarriedForward" numeric(18,2) NOT NULL, "taxableGain" numeric(18,2) NOT NULL, "taxDue" numeric(18,2) NOT NULL, "lossCarriedToNextMonth" numeric(18,2) NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_9cbc8f0fff34ba8827b135097eb" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_tax_assessment_user_month_class_modality" ON "tax_monthly_assessments" ("userId", "referenceMonth", "assetClass", "modality") `,
    );
    await queryRunner.query(
      `ALTER TABLE "tax_monthly_assessments" ADD CONSTRAINT "FK_0a21995c140afca979d3a500ff4" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tax_monthly_assessments" DROP CONSTRAINT "FK_0a21995c140afca979d3a500ff4"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."uq_tax_assessment_user_month_class_modality"`,
    );
    await queryRunner.query(`DROP TABLE "tax_monthly_assessments"`);
    await queryRunner.query(
      `DROP TYPE "public"."tax_monthly_assessments_modality_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."tax_monthly_assessments_assetclass_enum"`,
    );
  }
}
