import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase6bWallets1787186422100 implements MigrationInterface {
  name = 'Phase6bWallets1787186422100';

  public async up(queryRunner: QueryRunner): Promise<void> {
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

    // Toda conta existente ganha a carteira Principal — é o destino do
    // backfill e o default de todo registro futuro.
    await queryRunner.query(
      `INSERT INTO "wallets" ("userId", "name", "isDefault") SELECT "id", 'Principal', true FROM "users"`,
    );

    await queryRunner.query(
      `CREATE TABLE "position_wallet_assignments" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "assetId" uuid NOT NULL, "custodianId" uuid NOT NULL, "walletId" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_0f1c5b2a83e4d6b7c8a9e0f1a2b" PRIMARY KEY ("id"))`,
    );
    // O unique é o invariante central da fase: uma posição (ativo +
    // custodiante) pertence a exatamente UMA carteira. É o que permite a
    // preço médio, custódia e fiscal seguirem ignorando o eixo carteira.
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

    // Toda posição já existente vai para a Principal.
    await queryRunner.query(
      `INSERT INTO "position_wallet_assignments" ("userId", "assetId", "custodianId", "walletId")
       SELECT DISTINCT o."userId", o."assetId", o."custodianId", w."id"
         FROM "operations" o
         JOIN "wallets" w ON w."userId" = o."userId" AND w."isDefault" = true
        WHERE o."deletedAt" IS NULL`,
    );

    // Renda fixa é indivisível: leva walletId direto na linha.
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

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."ix_fixed_income_user_wallet"`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP CONSTRAINT "FK_7e5f6a8b9c0d1e2f3a4b5c6d7e8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP COLUMN "walletId"`,
    );
    await queryRunner.query(`DROP TABLE "position_wallet_assignments"`);
    await queryRunner.query(`DROP TABLE "wallets"`);
  }
}
