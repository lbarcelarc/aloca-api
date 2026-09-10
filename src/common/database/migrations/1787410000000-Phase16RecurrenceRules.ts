import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lançamento recorrente (Bloco 5).
 *
 * Salário, aluguel e assinatura eram digitados todo mês. Esta migration
 * traz a REGRA que os gera e o vínculo da ocorrência com ela.
 *
 * ---
 * POR QUE UMA TABELA, E NÃO REUSAR `parentTransactionId`
 *
 * A razão inteira está no docblock de `RecurrenceRule`, e ela veio de
 * medição contra Postgres 16 em 10/09/2026, não de gosto: a FK
 * auto-referente de `transactions` é `ON DELETE CASCADE`, e apagar o
 * "pai" levou junto as ocorrências JÁ PAGAS — sobraram zero linhas.
 * Soft-deletar o pai deixou filhos vivos apontando para uma linha
 * invisível. E `installmentNumber`/`installmentTotal` são `NOT NULL
 * default 1`: série SEM FIM não tem total que caiba ali.
 *
 * ---
 * O QUE ESTA MIGRATION FAZ, E POR QUE CADA PEDAÇO
 *
 *  1. `recurrence_rules` — a regra, com o fim guardado como o dono o
 *     disse (data, contagem ou nenhum dos dois) e `materializedThrough`,
 *     que é o `coveredThrough` deste bloco.
 *  2. `transactions.recurrenceId` — o vínculo, `ON DELETE SET NULL`.
 *  3. `uq_transactions_recurrence_competence` — a unique PARCIAL que
 *     torna o top-up idempotente, e que é SEM o filtro de `deletedAt` de
 *     propósito (ver abaixo).
 *  4. `chk_transactions_recurrence_shape` — ocorrência não é parcela.
 *
 * ---
 * ⚠️ A UNIQUE NÃO FILTRA `deletedAt`, AO CONTRÁRIO DE TODA OUTRA DAQUI
 *
 * As duas formas foram medidas em 10/09/2026, no mesmo banco:
 *
 *   COM `WHERE deletedAt IS NULL`: apagar a ocorrência de janeiro e rodar
 *   o top-up RESSUSCITA janeiro. A linha apagada deixa de ocupar a chave.
 *
 *   SEM o filtro: a linha apagada vira LÁPIDE. O top-up seguinte inseriu
 *   0 e janeiro ficou com 1 linha e 0 vivas — a exclusão gruda.
 *
 * "Excluí e reapareceu" é defeito de app de calendário. O preço assumido
 * é que o mês excluído não volta nem a pedido; a saída é lançá-lo à mão.
 *
 * ---
 * ADITIVA, E POR QUE NENHUMA LINHA EXISTENTE PODE VIOLAR OS CHECKS NOVOS
 *
 * `chk_transactions_recurrence_shape` é `"recurrenceId" IS NULL OR (...)`,
 * e `recurrenceId` é criada NESTA migration: toda linha existente nasce
 * com NULL e satisfaz o predicado pelo primeiro ramo. Não há guarda de
 * contagem antes dele de propósito — uma checagem que não pode falhar é
 * condição morta com cara de garantia, que é a família de teste vazio
 * que este projeto já catalogou sete vezes. O `ADD CONSTRAINT` valida a
 * tabela inteira de qualquer forma, e foi medido que passa.
 *
 * `chk_recurrence_rules_shape` incide sobre tabela recém-criada e vazia.
 *
 * Isso NÃO a torna inócua: `start:render` roda `migration:run` no BOOT, e
 * migration que falha não derruba a feature nova — derruba o serviço
 * inteiro. Por isso os `DROP ... IF EXISTS` nos objetos que a própria
 * migration recria logo abaixo, na mesma razão da Phase10 e da Phase15:
 * um banco em que alguém rodou `synchronize` local não pode derrubar o
 * boot por causa de um objeto duplicado.
 *
 * ---
 * O `down` RECUSA COM REGRA GRAVADA
 *
 * Reverter derruba `recurrence_rules` inteira, e a regra NÃO é
 * reconstruível a partir das ocorrências: intervalo, forma do fim e
 * horizonte não se inferem de um punhado de linhas iguais. As
 * ocorrências em si sobrevivem à reversão como lançamentos comuns — o
 * dinheiro não some —, mas o que gera os PRÓXIMOS some. Por isso recusa
 * em vez de apagar, no mesmo desenho do `down` da Phase8b e da Phase15.
 */
export class Phase16RecurrenceRules1787410000000 implements MigrationInterface {
  name = 'Phase16RecurrenceRules1787410000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // TIPO NOVO, nunca `ALTER TYPE ... ADD VALUE`: a armadilha do Bloco 4a
    // é que um valor acrescentado a um enum EXISTENTE não pode ser usado
    // na mesma transação, e aqui o tipo é referenciado pelo CREATE TABLE
    // logo abaixo. Tipo recém-criado pode, então tudo fica atômico.
    await queryRunner.query(
      `CREATE TYPE "public"."recurrence_rules_type_enum" AS ENUM('INCOME', 'EXPENSE')`,
    );

    await queryRunner.query(
      `CREATE TABLE "recurrence_rules" (
         "id" SERIAL NOT NULL,
         "userId" integer NOT NULL,
         "type" "public"."recurrence_rules_type_enum" NOT NULL,
         "amount" numeric(18,2) NOT NULL,
         "description" character varying(160) NOT NULL,
         "categoryId" integer NOT NULL,
         "accountId" integer NOT NULL,
         "intervalMonths" integer NOT NULL,
         "startDate" date NOT NULL,
         "firstDueDate" date,
         "endDate" date,
         "maxOccurrences" integer,
         "materializedThrough" date,
         "suspendedAt" TIMESTAMP WITH TIME ZONE,
         "suspendedReason" character varying(200),
         "notes" character varying(500),
         "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         "deletedAt" TIMESTAMP WITH TIME ZONE,
         CONSTRAINT "chk_recurrence_rules_shape" CHECK (
           "intervalMonths" >= 1
           AND "intervalMonths" <= 12
           AND "amount" > 0
           AND NOT ("endDate" IS NOT NULL AND "maxOccurrences" IS NOT NULL)
           AND ("maxOccurrences" IS NULL OR "maxOccurrences" >= 1)
           AND ("endDate" IS NULL OR "endDate" >= "startDate")
         ),
         CONSTRAINT "PK_6bc19c65df8c43245ba79852966" PRIMARY KEY ("id")
       )`,
    );

    await queryRunner.query(
      `CREATE INDEX "ix_recurrence_rules_user" ON "recurrence_rules" ("userId")`,
    );

    await queryRunner.query(
      `ALTER TABLE "recurrence_rules" ADD CONSTRAINT "FK_2a408a4ffb2aefc92cacf17c043"
         FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    // RESTRICT nas duas irmãs, e ele NÃO é a proteção: `softDelete` é
    // UPDATE de `deletedAt` e não dispara FK nenhuma. Quem recusa apagar
    // categoria ou conta com regra viva é a contagem no service. O
    // RESTRICT só decide o hard delete de `DELETE /users/me`, e por isso
    // `recurrence_rules` entra em `DELETION_ORDER` ANTES das duas.
    await queryRunner.query(
      `ALTER TABLE "recurrence_rules" ADD CONSTRAINT "FK_39055e724f44129aa1941d42f8c"
         FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "recurrence_rules" ADD CONSTRAINT "FK_8138c16af99e432008809981e1d"
         FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "recurrenceId" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "FK_d2b8cb1e5a824bb6bb7e460433c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "FK_d2b8cb1e5a824bb6bb7e460433c"
         FOREIGN KEY ("recurrenceId") REFERENCES "recurrence_rules"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "uq_transactions_recurrence_competence"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_transactions_recurrence_competence"
         ON "transactions" ("recurrenceId", "competenceDate")
         WHERE "recurrenceId" IS NOT NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "chk_transactions_recurrence_shape"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "chk_transactions_recurrence_shape" CHECK (
         "recurrenceId" IS NULL
         OR (
           "parentTransactionId" IS NULL
           AND "installmentNumber" = 1
           AND "installmentTotal" = 1
           AND "installmentPlanAmount" IS NULL
           AND "operationId" IS NULL
           AND "type" <> 'TRANSFER'
         )
       )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Conta TODAS as regras, inclusive as soft-deletadas: a reversão
    // derruba a tabela, e uma regra apagada ainda é o registro de onde
    // vieram as ocorrências passadas.
    const [{ count }] = (await queryRunner.query(
      `SELECT count(*)::int AS count FROM "recurrence_rules"`,
    )) as [{ count: number }];

    if (count > 0) {
      throw new Error(
        `Reverter esta migration apagaria ${count} regra(s) de recorrência, ` +
          'e a regra NÃO é reconstruível a partir dos lançamentos que ela ' +
          'gerou: intervalo, forma do fim e horizonte não se inferem de um ' +
          'punhado de linhas iguais. Os lançamentos já gerados sobrevivem ' +
          'como lançamentos comuns, mas o que fabrica os próximos some. ' +
          'Exclua as regras pela API antes de reverter, se for mesmo isso ' +
          'que se quer.',
      );
    }

    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "chk_transactions_recurrence_shape"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "uq_transactions_recurrence_competence"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "FK_d2b8cb1e5a824bb6bb7e460433c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP COLUMN IF EXISTS "recurrenceId"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "recurrence_rules"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."recurrence_rules_type_enum"`,
    );
  }
}
