import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase6cAuditLog1787200114300 implements MigrationInterface {
  name = 'Phase6cAuditLog1787200114300';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."audit_logs_action_enum" AS ENUM('CREATE', 'UPDATE', 'DELETE')`,
    );
    // `entityName` é varchar, e não enum do Postgres, de propósito: auditar
    // uma entity nova deve custar uma linha na allow-list em TypeScript, não
    // um ALTER TYPE. `entityId` não tem FK: o log precisa sobreviver ao
    // registro auditado, inclusive ao hard delete de Goal.
    await queryRunner.query(
      `CREATE TABLE "audit_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "entityName" character varying(40) NOT NULL, "entityId" uuid NOT NULL, "action" "public"."audit_logs_action_enum" NOT NULL, "changes" jsonb NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY ("id"))`,
    );
    // Índice único da tabela, e é exatamente a consulta do endpoint
    // (registro + ordem cronológica). Auditoria escreve muito mais do que lê;
    // índice a mais aqui é custo sem retorno.
    await queryRunner.query(
      `CREATE INDEX "ix_audit_record" ON "audit_logs" ("userId", "entityName", "entityId", "createdAt")`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "FK_bd2726fd31b35443f2245b93ba0" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "FK_bd2726fd31b35443f2245b93ba0"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_audit_record"`);
    await queryRunner.query(`DROP TABLE "audit_logs"`);
    await queryRunner.query(`DROP TYPE "public"."audit_logs_action_enum"`);
  }
}
