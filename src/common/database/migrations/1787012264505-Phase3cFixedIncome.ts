import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase3cFixedIncome1787012264505 implements MigrationInterface {
  name = 'Phase3cFixedIncome1787012264505';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."fixed_income_applications_papertype_enum" AS ENUM('CDB', 'LCI', 'LCA')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."fixed_income_applications_indextype_enum" AS ENUM('CDI', 'IPCA', 'PREFIXADO')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."fixed_income_applications_status_enum" AS ENUM('ATIVA', 'RESGATADA')`,
    );
    await queryRunner.query(
      `CREATE TABLE "fixed_income_applications" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "custodianId" uuid NOT NULL, "paperType" "public"."fixed_income_applications_papertype_enum" NOT NULL, "indexType" "public"."fixed_income_applications_indextype_enum" NOT NULL, "contractedRate" numeric(7,4) NOT NULL, "principal" numeric(18,2) NOT NULL, "applicationDate" date NOT NULL, "status" "public"."fixed_income_applications_status_enum" NOT NULL DEFAULT 'ATIVA', "redemptionDate" date, "grossRedemptionValue" numeric(18,2), "iofWithheld" numeric(18,2), "irWithheld" numeric(18,2), "netRedemptionValue" numeric(18,2), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_a18c428f7a7d38cd1a52256d732" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_fixed_income_user_status" ON "fixed_income_applications" ("userId", "status") `,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ADD CONSTRAINT "FK_33213de0d14a2040f5cb0172dcc" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ADD CONSTRAINT "FK_ab728b032c85e1860e5dde007f9" FOREIGN KEY ("custodianId") REFERENCES "custodians"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP CONSTRAINT "FK_ab728b032c85e1860e5dde007f9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP CONSTRAINT "FK_33213de0d14a2040f5cb0172dcc"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_fixed_income_user_status"`,
    );
    await queryRunner.query(`DROP TABLE "fixed_income_applications"`);
    await queryRunner.query(
      `DROP TYPE "public"."fixed_income_applications_status_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."fixed_income_applications_indextype_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."fixed_income_applications_papertype_enum"`,
    );
  }
}
