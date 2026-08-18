import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase6aGoals1787100341220 implements MigrationInterface {
  name = 'Phase6aGoals1787100341220';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."goals_sourcetype_enum" AS ENUM('PATRIMONIO_TOTAL', 'CLASSE_ATIVO', 'CUSTODIANTE', 'MANUAL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."goals_sourceassetclass_enum" AS ENUM('ACAO', 'BDR', 'CRIPTO', 'RENDA_FIXA')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."goals_status_enum" AS ENUM('EM_ANDAMENTO', 'ATINGIDA', 'CANCELADA')`,
    );
    await queryRunner.query(
      `CREATE TABLE "goals" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "name" character varying(120) NOT NULL, "targetAmount" numeric(18,2) NOT NULL, "targetDate" date, "sourceType" "public"."goals_sourcetype_enum" NOT NULL, "sourceAssetClass" "public"."goals_sourceassetclass_enum", "sourceCustodianId" uuid, "manualAmount" numeric(18,2), "status" "public"."goals_status_enum" NOT NULL DEFAULT 'EM_ANDAMENTO', "achievedAt" TIMESTAMP WITH TIME ZONE, "achievedAmount" numeric(18,2), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_26e17b251afab35580dff769223" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_goals_user_status" ON "goals" ("userId", "status")`,
    );

    // Rede de segurança para a coerência sourceType <-> campo da fonte, que
    // o service valida na entrada: exatamente um campo preenchido por tipo.
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "ck_goals_source_coherence" CHECK (
        ("sourceType" = 'PATRIMONIO_TOTAL' AND "sourceAssetClass" IS NULL AND "sourceCustodianId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'CLASSE_ATIVO' AND "sourceAssetClass" IS NOT NULL AND "sourceCustodianId" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'CUSTODIANTE' AND "sourceCustodianId" IS NOT NULL AND "sourceAssetClass" IS NULL AND "manualAmount" IS NULL)
        OR ("sourceType" = 'MANUAL' AND "manualAmount" IS NOT NULL AND "sourceAssetClass" IS NULL AND "sourceCustodianId" IS NULL)
      )`,
    );
    // Meta ATINGIDA carrega sempre o snapshot congelado; meta não atingida nunca carrega.
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "ck_goals_achieved_snapshot" CHECK (
        ("status" = 'ATINGIDA' AND "achievedAt" IS NOT NULL AND "achievedAmount" IS NOT NULL)
        OR ("status" <> 'ATINGIDA' AND "achievedAt" IS NULL AND "achievedAmount" IS NULL)
      )`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "ck_goals_target_amount_positive" CHECK ("targetAmount" > 0)`,
    );

    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "FK_57dd8a3fc0c0b4b0f0e8f2b2a11" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "FK_2f5a1c6d3b8e4a7c9d0e1f2a3b4" FOREIGN KEY ("sourceCustodianId") REFERENCES "custodians"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "FK_2f5a1c6d3b8e4a7c9d0e1f2a3b4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "FK_57dd8a3fc0c0b4b0f0e8f2b2a11"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_goals_user_status"`);
    await queryRunner.query(`DROP TABLE "goals"`);
    await queryRunner.query(`DROP TYPE "public"."goals_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."goals_sourceassetclass_enum"`);
    await queryRunner.query(`DROP TYPE "public"."goals_sourcetype_enum"`);
  }
}
