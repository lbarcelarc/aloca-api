import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bloco 1 das remoções, segundo grupo: derruba `goals`.
 *
 * Roda ANTES do drop de `wallets`: `goals.sourceWalletId` referencia
 * `wallets(id)` com FK RESTRICT, e derrubar a carteira primeiro esbarraria
 * nessa referência.
 *
 * Além da tabela, saem três objetos que não caem sozinhos e que ficariam
 * órfãos no schema:
 *
 * - `goals_sourceassetclass_enum` é um tipo PRÓPRIO de goals. Tem o mesmo
 *   conteúdo do enum de `assets`, o que engana à primeira leitura: são dois
 *   tipos distintos no Postgres, e este só é usado aqui.
 * - `goals_sourcetype_enum` e `goals_status_enum`, idem.
 *
 * O `down` recria a estrutura, nunca as metas. Elas eram dado sintético e
 * foram descartadas junto com a feature; recriá-las "por segurança" seria
 * inventar objetivo financeiro que ninguém definiu.
 *
 * O `down` recria `sourceWalletId` e a FK para `wallets`, e não a versão
 * pré-6b da tabela: o estado a restaurar é o que existia imediatamente antes
 * DESTA migration, senão um `revert` seguido de `migration:run` falharia ao
 * derrubar uma FK que a volta não teria recriado. Isso pressupõe `wallets`
 * de pé — e está garantido pela ordem: `DropWallets` tem timestamp maior,
 * então é revertida primeiro.
 */
export class DropGoals1787260000200 implements MigrationInterface {
  name = 'DropGoals1787260000200';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "FK_8f6a7b9c0d1e2f3a4b5c6d7e8f9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "FK_2f5a1c6d3b8e4a7c9d0e1f2a3b4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "FK_57dd8a3fc0c0b4b0f0e8f2b2a11"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "ck_goals_source_coherence"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "ck_goals_achieved_snapshot"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" DROP CONSTRAINT "ck_goals_target_amount_positive"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_goals_user_status"`);
    await queryRunner.query(`DROP TABLE "goals"`);
    await queryRunner.query(`DROP TYPE "public"."goals_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."goals_sourceassetclass_enum"`);
    await queryRunner.query(`DROP TYPE "public"."goals_sourcetype_enum"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."goals_sourcetype_enum" AS ENUM('PATRIMONIO_TOTAL', 'CLASSE_ATIVO', 'CUSTODIANTE', 'CARTEIRA', 'MANUAL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."goals_sourceassetclass_enum" AS ENUM('ACAO', 'BDR', 'CRIPTO', 'RENDA_FIXA')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."goals_status_enum" AS ENUM('EM_ANDAMENTO', 'ATINGIDA', 'CANCELADA')`,
    );
    await queryRunner.query(
      `CREATE TABLE "goals" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "name" character varying(120) NOT NULL, "targetAmount" numeric(18,2) NOT NULL, "targetDate" date, "sourceType" "public"."goals_sourcetype_enum" NOT NULL, "sourceAssetClass" "public"."goals_sourceassetclass_enum", "sourceCustodianId" uuid, "sourceWalletId" uuid, "manualAmount" numeric(18,2), "status" "public"."goals_status_enum" NOT NULL DEFAULT 'EM_ANDAMENTO', "achievedAt" TIMESTAMP WITH TIME ZONE, "achievedAmount" numeric(18,2), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_26e17b251afab35580dff769223" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_goals_user_status" ON "goals" ("userId", "status")`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "ck_goals_target_amount_positive" CHECK ("targetAmount" > 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "ck_goals_achieved_snapshot" CHECK (
        ("status" = 'ATINGIDA' AND "achievedAt" IS NOT NULL AND "achievedAmount" IS NOT NULL)
        OR ("status" <> 'ATINGIDA' AND "achievedAt" IS NULL AND "achievedAmount" IS NULL)
      )`,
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
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "FK_57dd8a3fc0c0b4b0f0e8f2b2a11" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "FK_2f5a1c6d3b8e4a7c9d0e1f2a3b4" FOREIGN KEY ("sourceCustodianId") REFERENCES "custodians"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "goals" ADD CONSTRAINT "FK_8f6a7b9c0d1e2f3a4b5c6d7e8f9" FOREIGN KEY ("sourceWalletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }
}
