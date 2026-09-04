import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Índices de suporte para limpeza periódica (cleanup) de refresh tokens.
 *
 * A limpeza de tokens mortos filtra por:
 *   expiresAt < :cutoff OR (revokedAt IS NOT NULL AND revokedAt < :cutoff)
 *
 * Sem estes índices, qualquer rotina periódica de purge faria Full Table Scan
 * na tabela `refresh_tokens`.
 */
export class Phase14IndexRefreshTokenCleanup1787390000000 implements MigrationInterface {
  name = 'Phase14IndexRefreshTokenCleanup1787390000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "ix_refresh_tokens_expires_at" ON "refresh_tokens" ("expiresAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_refresh_tokens_revoked_at" ON "refresh_tokens" ("revokedAt") WHERE "revokedAt" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "ix_refresh_tokens_revoked_at"`);
    await queryRunner.query(`DROP INDEX "ix_refresh_tokens_expires_at"`);
  }
}
