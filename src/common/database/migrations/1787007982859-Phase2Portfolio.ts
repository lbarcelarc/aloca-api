import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase2Portfolio1787007982859 implements MigrationInterface {
  name = 'Phase2Portfolio1787007982859';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."assets_class_enum" AS ENUM('ACAO', 'BDR', 'CRIPTO', 'RENDA_FIXA')`,
    );
    await queryRunner.query(
      `CREATE TABLE "assets" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "ticker" character varying(20) NOT NULL, "name" character varying(120) NOT NULL, "class" "public"."assets_class_enum" NOT NULL, "currency" character(3) NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_da96729a8b113377cfb6a62439c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_assets_user_ticker_class" ON "assets" ("userId", "ticker", "class") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "custodians" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "name" character varying(80) NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_3f24b16cec05a0df34f31dbafe1" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_custodians_user_name" ON "custodians" ("userId", "name") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."operations_type_enum" AS ENUM('BUY', 'SELL', 'SPLIT', 'REVERSE_SPLIT', 'BONUS', 'DIVIDEND', 'JCP')`,
    );
    await queryRunner.query(
      `CREATE TABLE "operations" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "assetId" uuid NOT NULL, "custodianId" uuid NOT NULL, "type" "public"."operations_type_enum" NOT NULL, "operationDate" date NOT NULL, "quantity" numeric(24,8), "unitPrice" numeric(18,8), "fees" numeric(18,2), "splitRatioFrom" integer, "splitRatioTo" integer, "bonusQuantity" numeric(24,8), "bonusCostValue" numeric(18,2), "totalAmount" numeric(18,2), "notes" character varying(500), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_7b62d84d6f9912b975987165856" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_op_position" ON "operations" ("userId", "assetId", "custodianId", "operationDate") `,
    );
    await queryRunner.query(
      `ALTER TABLE "assets" ADD CONSTRAINT "FK_d8cf9bdec7d2fad0852aec349c1" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "custodians" ADD CONSTRAINT "FK_19aa1e37379a3ed6283defd745a" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "operations" ADD CONSTRAINT "FK_2120212425c06cf59434e1089af" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "operations" ADD CONSTRAINT "FK_fa37ba26e3c20df47c220da068e" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "operations" ADD CONSTRAINT "FK_293f1ba9756669b7906071ef79e" FOREIGN KEY ("custodianId") REFERENCES "custodians"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "operations" DROP CONSTRAINT "FK_293f1ba9756669b7906071ef79e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "operations" DROP CONSTRAINT "FK_fa37ba26e3c20df47c220da068e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "operations" DROP CONSTRAINT "FK_2120212425c06cf59434e1089af"`,
    );
    await queryRunner.query(
      `ALTER TABLE "custodians" DROP CONSTRAINT "FK_19aa1e37379a3ed6283defd745a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "assets" DROP CONSTRAINT "FK_d8cf9bdec7d2fad0852aec349c1"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_op_position"`);
    await queryRunner.query(`DROP TABLE "operations"`);
    await queryRunner.query(`DROP TYPE "public"."operations_type_enum"`);
    await queryRunner.query(`DROP INDEX "public"."uq_custodians_user_name"`);
    await queryRunner.query(`DROP TABLE "custodians"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_assets_user_ticker_class"`,
    );
    await queryRunner.query(`DROP TABLE "assets"`);
    await queryRunner.query(`DROP TYPE "public"."assets_class_enum"`);
  }
}
