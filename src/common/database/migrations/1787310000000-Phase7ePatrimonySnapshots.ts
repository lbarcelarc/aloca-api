import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Snapshot mensal de patrimônio (Bloco 3e).
 *
 * `basis` nasce com os dois valores no enum, mesmo sem cotação no
 * sistema: é o campo que impede a série de misturar "quanto custou" com
 * "quanto vale" no dia em que o market-data existir — e essa mistura não
 * teria conserto retroativo.
 *
 * Tabela nova, nenhuma coluna existente tocada: compatível com o código
 * antigo por construção.
 */
export class Phase7ePatrimonySnapshots1787310000000 implements MigrationInterface {
  name = 'Phase7ePatrimonySnapshots1787310000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."patrimony_snapshots_basis_enum" AS ENUM('COST', 'MARKET')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."patrimony_snapshots_assetclass_enum" AS ENUM('ACAO', 'BDR', 'CRIPTO', 'RENDA_FIXA')`,
    );
    await queryRunner.query(
      `CREATE TABLE "patrimony_snapshots" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "referenceMonth" date NOT NULL, "basis" "public"."patrimony_snapshots_basis_enum" NOT NULL, "assetClass" "public"."patrimony_snapshots_assetclass_enum" NOT NULL, "value" numeric(18,2) NOT NULL, "capturedAt" TIMESTAMP WITH TIME ZONE NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_1e2f3a4b5c6d7e8f9a0b1c2d3e4" PRIMARY KEY ("id"))`,
    );
    // A unique é o que torna "gravar duas vezes" inofensivo: a segunda
    // gravação encontra a linha e decide o que fazer com ela (recalcular,
    // no caso de COST), em vez de duplicar o ponto da série.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_patrimony_snapshot" ON "patrimony_snapshots" ("userId", "referenceMonth", "basis", "assetClass")`,
    );
    await queryRunner.query(
      `ALTER TABLE "patrimony_snapshots" ADD CONSTRAINT "FK_8b9c0d1e2f3a4b5c6d7e8f9a0b1" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "patrimony_snapshots" DROP CONSTRAINT "FK_8b9c0d1e2f3a4b5c6d7e8f9a0b1"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_patrimony_snapshot"`);
    await queryRunner.query(`DROP TABLE "patrimony_snapshots"`);
    await queryRunner.query(
      `DROP TYPE "public"."patrimony_snapshots_assetclass_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."patrimony_snapshots_basis_enum"`,
    );
  }
}
