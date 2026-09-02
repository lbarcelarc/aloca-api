import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Limite do cartão — Fase 2 do cartão de crédito.
 *
 * ADITIVA: uma coluna nullable e a substituição de um CHECK que toda linha
 * existente já satisfaz (nenhuma tem `creditLimit`, e nulo é válido nos dois
 * ramos). Não há `ALTER TYPE`, então a armadilha do enum do Bloco 4a não se
 * aplica.
 *
 * **NULO É ESTADO PERMANENTE E LEGÍTIMO**, não pendência: o campo é opcional
 * e cartão sem limite cadastrado continua funcionando inteiro — o que ele não
 * tem é a barra. Por isso não há backfill: não existe limite para inventar, e
 * chutar um faria a barra mentir desde o primeiro dia, que é o oposto do que
 * a feature existe para fazer.
 *
 * **O CHECK é SUBSTITUÍDO, não acrescentado**, porque a forma do cartão é uma
 * regra só: quem descreve "o que um CREDIT_CARD precisa ter" já é o
 * `chk_accounts_credit_card_shape`, e um segundo CHECK ao lado partiria a
 * mesma invariante em dois lugares que podem divergir. As duas cláusulas
 * novas:
 *
 * - em cartão, `creditLimit` é nulo OU maior que zero — limite zero não é
 *   "sem limite", é "não cabe nada", e as duas coisas precisam ser
 *   distinguíveis; negativo não significa nada;
 * - fora de cartão, `creditLimit` é sempre nulo, na mesma simetria que
 *   `closingDay`/`dueDay` já tinham. Conta corrente não tem limite de
 *   crédito, e cheque especial é outro conceito (ele já vive no
 *   `initialBalance` negativo).
 *
 * O `down` DROPA sem recusar, ao contrário do `down` do CDI indexado. A
 * diferença é o que se perde: lá, reverter converteria dívida em taxa
 * inventada; aqui, `creditLimit` não alimenta cálculo nenhum — é informação
 * de tela, e perdê-la devolve exatamente o estado anterior.
 */
export class Phase13CreditCardLimit1787380000000 implements MigrationInterface {
  name = 'Phase13CreditCardLimit1787380000000';

  private readonly withLimit =
    `CASE WHEN "type" = 'CREDIT_CARD' ` +
    `THEN "closingDay" IS NOT NULL AND "dueDay" IS NOT NULL ` +
    `AND "closingDay" BETWEEN 1 AND 31 AND "dueDay" BETWEEN 1 AND 31 ` +
    `AND ("creditLimit" IS NULL OR "creditLimit" > 0) ` +
    `ELSE "closingDay" IS NULL AND "dueDay" IS NULL AND "creditLimit" IS NULL END`;

  private readonly withoutLimit =
    `CASE WHEN "type" = 'CREDIT_CARD' ` +
    `THEN "closingDay" IS NOT NULL AND "dueDay" IS NOT NULL ` +
    `AND "closingDay" BETWEEN 1 AND 31 AND "dueDay" BETWEEN 1 AND 31 ` +
    `ELSE "closingDay" IS NULL AND "dueDay" IS NULL END`;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "accounts" ADD COLUMN "creditLimit" numeric(18,2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" DROP CONSTRAINT "chk_accounts_credit_card_shape"`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" ADD CONSTRAINT "chk_accounts_credit_card_shape" CHECK (${this.withLimit})`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "accounts" DROP CONSTRAINT "chk_accounts_credit_card_shape"`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" ADD CONSTRAINT "chk_accounts_credit_card_shape" CHECK (${this.withoutLimit})`,
    );
    await queryRunner.query(`ALTER TABLE "accounts" DROP COLUMN "creditLimit"`);
  }
}
