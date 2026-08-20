import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bloco 1 das remoções: derruba `audit_logs`.
 *
 * Vem ANTES do drop de `allocation_targets` de propósito. O log guardava
 * `entityName`/`entityId` sem FK, mas auditava AllocationTarget entre outras
 * entities: apagar primeiro a tabela auditada deixaria linhas de log
 * apontando para um registro de uma tabela que não existe mais — lixo com
 * cara de histórico.
 *
 * O `down` recria a ESTRUTURA, nunca o conteúdo. Um log de auditoria
 * restaurado vazio é a leitura honesta: o histórico foi descartado com a
 * feature, e era dado sintético.
 */
export class DropAuditLogs1787260000000 implements MigrationInterface {
  name = 'DropAuditLogs1787260000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "FK_bd2726fd31b35443f2245b93ba0"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_audit_record"`);
    await queryRunner.query(`DROP TABLE "audit_logs"`);
    await queryRunner.query(`DROP TYPE "public"."audit_logs_action_enum"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."audit_logs_action_enum" AS ENUM('CREATE', 'UPDATE', 'DELETE')`,
    );
    await queryRunner.query(
      `CREATE TABLE "audit_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "entityName" character varying(40) NOT NULL, "entityId" uuid NOT NULL, "action" "public"."audit_logs_action_enum" NOT NULL, "changes" jsonb NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_audit_record" ON "audit_logs" ("userId", "entityName", "entityId", "createdAt")`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "FK_bd2726fd31b35443f2245b93ba0" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }
}
