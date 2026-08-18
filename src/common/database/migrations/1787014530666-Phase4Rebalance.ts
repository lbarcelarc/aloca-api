import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase4Rebalance1787014530666 implements MigrationInterface {
  name = 'Phase4Rebalance1787014530666';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."allocation_targets_assetclass_enum" AS ENUM('ACAO', 'BDR', 'CRIPTO', 'RENDA_FIXA')`,
    );
    await queryRunner.query(
      `CREATE TABLE "allocation_targets" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "assetId" uuid, "assetClass" "public"."allocation_targets_assetclass_enum", "targetPercentage" numeric(5,2) NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_8ee28e54d34d1584d5c4cd72a15" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_allocation_target_user_class" ON "allocation_targets" ("userId", "assetClass") WHERE "assetClass" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_allocation_target_user_asset" ON "allocation_targets" ("userId", "assetId") WHERE "assetId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "allocation_targets" ADD CONSTRAINT "FK_304c7f00a338397e8f2c447fbff" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "allocation_targets" ADD CONSTRAINT "FK_353900d41c26aa1c108302cb273" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "allocation_targets" DROP CONSTRAINT "FK_353900d41c26aa1c108302cb273"`,
    );
    await queryRunner.query(
      `ALTER TABLE "allocation_targets" DROP CONSTRAINT "FK_304c7f00a338397e8f2c447fbff"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."uq_allocation_target_user_asset"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."uq_allocation_target_user_class"`,
    );
    await queryRunner.query(`DROP TABLE "allocation_targets"`);
    await queryRunner.query(
      `DROP TYPE "public"."allocation_targets_assetclass_enum"`,
    );
  }
}
