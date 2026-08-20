import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bloco 1 das remoções, segundo grupo: derruba `wallets` e
 * `position_wallet_assignments`, e tira `walletId` de
 * `fixed_income_applications`.
 *
 * A ordem do `up` é ditada pelas FKs, todas RESTRICT apontando para
 * `wallets`:
 *
 *   1. `goals.sourceWalletId` — já saiu na DropGoals, que roda antes.
 *   2. `fixed_income_applications.walletId` — coluna NOT NULL na própria
 *      linha, porque aplicação de renda fixa é indivisível.
 *   3. `position_wallet_assignments` — a tabela inteira é a atribuição.
 *   4. `wallets`, por último.
 *
 * O `DROP COLUMN` do item 2 já levaria junto o índice
 * `ix_fixed_income_user_wallet`; ele é derrubado explicitamente mesmo assim,
 * para que a leitura da migration mostre tudo o que sai — o índice era
 * composto (`userId`, `walletId`, `status`), e some inteiro, não só a
 * coluna dele.
 *
 * O `down` recria a estrutura E refaz a semeadura, o que é diferente do
 * `down` das outras remoções do Bloco 1. A razão é o NOT NULL: a coluna de
 * renda fixa não pode voltar sem uma carteira à qual apontar. Então a volta
 * repete o backfill da Phase6bWallets — carteira "Principal" por usuário,
 * toda posição existente atribuída a ela — que é a mesma decisão tomada
 * quando as carteiras nasceram, e não um dado inventado agora.
 */
export class DropWallets1787260000300 implements MigrationInterface {
  name = 'DropWallets1787260000300';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."ix_fixed_income_user_wallet"`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP CONSTRAINT "FK_7e5f6a8b9c0d1e2f3a4b5c6d7e8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP COLUMN "walletId"`,
    );

    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" DROP CONSTRAINT "FK_6d4e5f7a8b9c0d1e2f3a4b5c6d7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" DROP CONSTRAINT "FK_5c3d4e6f7a8b9c0d1e2f3a4b5c6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" DROP CONSTRAINT "FK_4b2c3d5e6f7a8b9c0d1e2f3a4b5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" DROP CONSTRAINT "FK_3a1b2c4d5e6f7a8b9c0d1e2f3a4"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_pos_wallet_assignment_wallet"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."uq_pos_wallet_assignment_pair"`,
    );
    await queryRunner.query(`DROP TABLE "position_wallet_assignments"`);

    await queryRunner.query(
      `ALTER TABLE "wallets" DROP CONSTRAINT "FK_2ecdb33f23e9a6fc392025c0b97"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_wallets_user_default"`);
    await queryRunner.query(`DROP INDEX "public"."uq_wallets_user_name"`);
    await queryRunner.query(`DROP TABLE "wallets"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "wallets" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "name" character varying(80) NOT NULL, "isDefault" boolean NOT NULL DEFAULT false, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_8402e5df5a30a229380e83e4f7e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_wallets_user_name" ON "wallets" ("userId", "name") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_wallets_user_default" ON "wallets" ("userId") WHERE "isDefault" = true AND "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallets" ADD CONSTRAINT "FK_2ecdb33f23e9a6fc392025c0b97" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `INSERT INTO "wallets" ("userId", "name", "isDefault") SELECT "id", 'Principal', true FROM "users"`,
    );

    await queryRunner.query(
      `CREATE TABLE "position_wallet_assignments" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "assetId" uuid NOT NULL, "custodianId" uuid NOT NULL, "walletId" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_0f1c5b2a83e4d6b7c8a9e0f1a2b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_pos_wallet_assignment_pair" ON "position_wallet_assignments" ("userId", "assetId", "custodianId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_pos_wallet_assignment_wallet" ON "position_wallet_assignments" ("userId", "walletId")`,
    );
    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" ADD CONSTRAINT "FK_3a1b2c4d5e6f7a8b9c0d1e2f3a4" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" ADD CONSTRAINT "FK_4b2c3d5e6f7a8b9c0d1e2f3a4b5" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" ADD CONSTRAINT "FK_5c3d4e6f7a8b9c0d1e2f3a4b5c6" FOREIGN KEY ("custodianId") REFERENCES "custodians"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "position_wallet_assignments" ADD CONSTRAINT "FK_6d4e5f7a8b9c0d1e2f3a4b5c6d7" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `INSERT INTO "position_wallet_assignments" ("userId", "assetId", "custodianId", "walletId")
       SELECT DISTINCT o."userId", o."assetId", o."custodianId", w."id"
         FROM "operations" o
         JOIN "wallets" w ON w."userId" = o."userId" AND w."isDefault" = true
        WHERE o."deletedAt" IS NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ADD "walletId" uuid`,
    );
    await queryRunner.query(
      `UPDATE "fixed_income_applications" f SET "walletId" = w."id" FROM "wallets" w WHERE w."userId" = f."userId" AND w."isDefault" = true`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ALTER COLUMN "walletId" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ADD CONSTRAINT "FK_7e5f6a8b9c0d1e2f3a4b5c6d7e8" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_fixed_income_user_wallet" ON "fixed_income_applications" ("userId", "walletId", "status")`,
    );
  }
}
