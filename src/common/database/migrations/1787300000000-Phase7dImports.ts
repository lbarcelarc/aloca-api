import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Importação de operações (Bloco 3d).
 *
 * `importBatchId` vai em `operations`, `assets` E `custodians`, não só nas
 * operações: um mapeamento de coluna errado cria ATIVO LIXO (o valor
 * "34,90" virando ticker) e corretora inventada, e desfazer o lote precisa
 * limpar isso também. Sem o vínculo nos cadastros, a primeira tentativa
 * errada deixaria sujeira permanente no catálogo.
 *
 * A FK é SET NULL, e não CASCADE, de propósito: apagar o registro do lote
 * não pode levar junto operações que o usuário decidiu manter. Desfazer é
 * uma operação explícita do service, com validação de custódia — nunca um
 * efeito colateral de FK.
 *
 * **Compatível com o código antigo**: só colunas nullable novas e uma
 * tabela nova. A API publicada não sabe que existem e segue gravando.
 */
export class Phase7dImports1787300000000 implements MigrationInterface {
  name = 'Phase7dImports1787300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."import_batches_source_enum" AS ENUM('B3_NEGOTIATION')`,
    );
    await queryRunner.query(
      `CREATE TABLE "import_batches" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "source" "public"."import_batches_source_enum" NOT NULL, "fileName" character varying(260) NOT NULL, "fileHash" character(64) NOT NULL, "rowCount" integer NOT NULL, "operationCount" integer NOT NULL, "undoneAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_9c8f2a7b1d3e4f5a6b7c8d9e0f1" PRIMARY KEY ("id"))`,
    );
    // Parcial em `undoneAt IS NULL`: desfazer o lote LIBERA o arquivo para
    // uma segunda tentativa, que é o fluxo esperado depois de um
    // mapeamento errado.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_import_batches_file" ON "import_batches" ("userId", "fileHash") WHERE "undoneAt" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "import_batches" ADD CONSTRAINT "FK_7a1b2c3d4e5f6a7b8c9d0e1f2a3" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    for (const table of ['operations', 'assets', 'custodians']) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD "importBatchId" uuid`,
      );
      await queryRunner.query(
        `CREATE INDEX "ix_${table}_import_batch" ON "${table}" ("importBatchId")`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD CONSTRAINT "fk_${table}_import_batch" FOREIGN KEY ("importBatchId") REFERENCES "import_batches"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['operations', 'assets', 'custodians']) {
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP CONSTRAINT "fk_${table}_import_batch"`,
      );
      await queryRunner.query(`DROP INDEX "public"."ix_${table}_import_batch"`);
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP COLUMN "importBatchId"`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE "import_batches" DROP CONSTRAINT "FK_7a1b2c3d4e5f6a7b8c9d0e1f2a3"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_import_batches_file"`);
    await queryRunner.query(`DROP TABLE "import_batches"`);
    await queryRunner.query(`DROP TYPE "public"."import_batches_source_enum"`);
  }
}
