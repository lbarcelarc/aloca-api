import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bloco 3 — contas de caixa com saldo.
 *
 * Cria `accounts` e torna `transactions.accountId` OBRIGATÓRIO.
 *
 * **SEM BACKFILL, e desta vez sem dilema.** O banco foi limpo antes desta
 * migration: zero usuário, zero transação, zero categoria (conferido em
 * 20/08/2026). Não há histórico para reconciliar, então a migration só
 * precisa criar a tabela, a coluna e a FK.
 *
 * O dilema que a limpeza dissolveu, registrado porque ele voltaria em
 * qualquer importação futura de extrato: uma conta padrão retroativa teria
 * que escolher entre nascer com `initialDate` de hoje — e aí o histórico
 * ficaria ANTES dela, fora do saldo — ou nascer com a data do primeiro
 * lançamento e saldo zero, e aí o saldo refletiria o histórico mas seria
 * falso para quem já tinha dinheiro em conta. Nenhuma das duas é
 * correta; a saída certa, quando o caso aparecer, é um lançamento
 * explícito de ajuste (ver o docblock de `Account.initialDate`).
 *
 * `ADD COLUMN ... NOT NULL` sem DEFAULT quebra se houver qualquer linha em
 * `transactions`. Em vez de deixar o Postgres reportar isso — e derrubar o
 * start do serviço inteiro com uma mensagem que não explica nada, já que
 * `start:render` roda a migration no boot —, a migration CHECA antes e
 * falha com a razão escrita por extenso.
 */
export class Phase7aAccounts1787270000000 implements MigrationInterface {
  name = 'Phase7aAccounts1787270000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      `SELECT COUNT(*)::int AS count FROM "transactions"`,
    )) as Array<{ count: number }>;

    if (count > 0) {
      throw new Error(
        `Phase7aAccounts: existem ${count} linha(s) em "transactions", e ` +
          'esta migration assume a tabela vazia (o banco foi limpo antes do ' +
          'Bloco 3). Com histórico, "accountId NOT NULL" precisa de uma ' +
          'decisão de backfill que ninguém tomou — e a resposta certa NÃO é ' +
          'inventar uma conta padrão com saldo zero. Ver o docblock desta ' +
          'migration antes de mexer.',
      );
    }

    await queryRunner.query(
      `CREATE TYPE "public"."accounts_type_enum" AS ENUM('CHECKING', 'SAVINGS', 'CASH')`,
    );
    await queryRunner.query(
      `CREATE TABLE "accounts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "name" character varying(80) NOT NULL, "type" "public"."accounts_type_enum" NOT NULL, "initialBalance" numeric(18,2) NOT NULL, "initialDate" date NOT NULL, "archivedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_5a7a02c20412299d198e097a8fe" PRIMARY KEY ("id"))`,
    );
    // Unique parcial em deletedAt IS NULL, como em categorias: `archivedAt`
    // fica FORA dela de propósito — arquivar não libera o nome, então
    // desarquivar nunca falha por colisão.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_accounts_user_name" ON "accounts" ("userId", "name") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" ADD CONSTRAINT "FK_3aa23c0a6d107393e8b40e3e2a6" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD "accountId" uuid NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_tx_user_account" ON "transactions" ("userId", "accountId")`,
    );
    // CASCADE, não RESTRICT: quem impede apagar conta com histórico é o 409
    // do AccountsService. A ação da FK só decide o que acontece no cascade
    // de DELETE /users/me, e ali apagar as transações junto é o certo — um
    // RESTRICT aqui seria mais uma FK entre tabelas irmãs capaz de derrubar
    // aquele delete (ver 6h no CLAUDE.md).
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "FK_9a4a1d1e4e8b1c1a5d6f7a8b9c0" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT "FK_9a4a1d1e4e8b1c1a5d6f7a8b9c0"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_tx_user_account"`);
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP COLUMN "accountId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" DROP CONSTRAINT "FK_3aa23c0a6d107393e8b40e3e2a6"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_accounts_user_name"`);
    await queryRunner.query(`DROP TABLE "accounts"`);
    await queryRunner.query(`DROP TYPE "public"."accounts_type_enum"`);
  }
}
