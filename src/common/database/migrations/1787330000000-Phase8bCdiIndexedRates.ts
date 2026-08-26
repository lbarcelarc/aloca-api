import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CDI indexado: a série do Banco Central e o modo de taxa (Bloco A do
 * market-data).
 *
 * ADITIVA por construção. Duas tabelas novas, dois tipos novos, duas
 * colunas nullable numa tabela existente e um CHECK que TODA linha
 * existente já satisfaz: tudo que está gravado hoje é
 * `rateMode = 'RESOLVED'` com `contractedRate` preenchido, que é
 * exatamente a forma exigida nesse modo.
 *
 * SEM BACKFILL, e a ausência é a decisão central desta feature. Converter
 * uma aplicação existente para `INDEXED` seria impossível sem inventar
 * número: um CDB gravado como 13,65% a.a. não diz se foi contratado a
 * 110% ou a 115% do CDI, e o percentual não sai da taxa efetiva sem saber
 * a série da época. Os dois modos coexistem em definitivo — `RESOLVED`
 * não é legado a ser migrado, é a forma certa de PREFIXADO para sempre.
 *
 * A ARMADILHA DO ENUM, de novo — a mesma do Bloco 4a:
 *
 * `rateMode` é TIPO NOVO, criado aqui, e não valor acrescentado a um enum
 * existente. Isso é o que permite usá-lo no `DEFAULT` e no CHECK dentro da
 * MESMA transação: o Postgres não deixa usar na transação corrente um
 * valor adicionado com `ALTER TYPE ... ADD VALUE`. O CHECK também
 * referencia `'CDI'` literalmente, que é valor de um enum PREEXISTENTE
 * (`fixed_income_applications_indextype_enum`) — comparar com literal é
 * permitido, o que não seria permitido é usar um valor recém-adicionado a
 * ele.
 *
 * E falhar aqui não falha só nesta feature: `start:render` roda
 * `migration:run` no BOOT, então migration quebrada em produção é
 * indisponibilidade total do serviço.
 */
export class Phase8bCdiIndexedRates1787330000000 implements MigrationInterface {
  name = 'Phase8bCdiIndexedRates1787330000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---- A série pública -------------------------------------------------
    //
    // SEM `userId`, e é a primeira exceção à convenção do projeto: o CDI de
    // uma data não pertence a ninguém. Baixar a mesma série uma vez por
    // usuário seria a versão cara de um erro conceitual, e multi-tenancy
    // aqui não protegeria nada — não há nada de ninguém para vazar.
    //
    // A tabela é CACHE, não fonte da verdade: a série do SGS é pública e
    // estável, então apagá-la inteira custa uma chamada HTTP e não perde
    // dado. É por isso que o preenchimento pode ser preguiçoso e não
    // precisa de CRON — o oposto do preço de mercado, que é
    // irreproduzível e obrigou o snapshot a materializar.
    await queryRunner.query(
      `CREATE TYPE "public"."index_rates_indextype_enum" AS ENUM('CDI')`,
    );
    await queryRunner.query(
      `CREATE TABLE "index_rates" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "indexType" "public"."index_rates_indextype_enum" NOT NULL,
         "referenceDate" date NOT NULL,
         "dailyRate" numeric(12,8) NOT NULL,
         "source" character varying(40) NOT NULL,
         "fetchedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
         CONSTRAINT "PK_index_rates" PRIMARY KEY ("id")
       )`,
    );
    // A unique é o que sustenta o `upsert` do preenchimento: sem ela, uma
    // busca sobreposta duplicaria dias e o produtório contaria o mesmo dia
    // duas vezes.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_index_rates_index_date" ON "index_rates" ("indexType", "referenceDate")`,
    );

    // ---- A janela já baixada ---------------------------------------------
    //
    // Uma linha por índice. Existe porque "o que temos" NÃO é dedutível das
    // linhas de `index_rates`: dia sem linha significa duas coisas
    // incompatíveis — dia sem pregão (nada a buscar) ou dia nunca buscado
    // (buraco). Sem esta tabela, dois pedidos de períodos separados
    // conviveriam com um vão silencioso no meio, e o produtório passaria
    // por cima dele contando MENOS dias úteis do que existiram.
    await queryRunner.query(
      `CREATE TYPE "public"."index_rate_coverage_indextype_enum" AS ENUM('CDI')`,
    );
    await queryRunner.query(
      `CREATE TABLE "index_rate_coverage" (
         "indexType" "public"."index_rate_coverage_indextype_enum" NOT NULL,
         "coveredFrom" date NOT NULL,
         "coveredThrough" date NOT NULL,
         "fetchedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
         CONSTRAINT "PK_index_rate_coverage" PRIMARY KEY ("indexType")
       )`,
    );

    // ---- O modo de taxa --------------------------------------------------
    await queryRunner.query(
      `CREATE TYPE "public"."fixed_income_applications_ratemode_enum" AS ENUM('RESOLVED', 'INDEXED')`,
    );
    // O DEFAULT é o que torna esta coluna aditiva: as linhas existentes
    // nascem RESOLVED, que é o que elas de fato são.
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications"
         ADD "rateMode" "public"."fixed_income_applications_ratemode_enum" NOT NULL DEFAULT 'RESOLVED'`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ADD "indexPercentage" numeric(7,4)`,
    );
    // `contractedRate` deixa de ser NOT NULL na COLUNA, e o invariante não
    // se perde — muda de lugar, como o `accountId` no Bloco 3c: quem passa
    // a exigi-lo é o CHECK, e só no modo em que ele faz sentido.
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ALTER COLUMN "contractedRate" DROP NOT NULL`,
    );

    // Os dois sentidos, e o segundo importa tanto quanto o primeiro:
    // RESOLVED sem taxa efetiva não sabe render, e INDEXED com taxa
    // efetiva tem um campo mentindo que a taxa foi contratada — quando ela
    // é derivada da série e muda com o período.
    //
    // `indexType = 'CDI'` em INDEXED não é excesso de zelo: uma linha
    // INDEXED com IPCA estouraria em TODA leitura, porque o código não
    // sabe apurar esse indexador. A garantia do banco acompanha o que o
    // código sabe fazer; ampliá-la é uma linha de migration no dia em que
    // o IPCA entrar.
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ADD CONSTRAINT "chk_fixed_income_rate_shape" CHECK (
         CASE WHEN "rateMode" = 'RESOLVED' THEN
           "contractedRate" IS NOT NULL AND "indexPercentage" IS NULL
         ELSE
           "contractedRate" IS NULL
           AND "indexPercentage" IS NOT NULL
           AND "indexType" = 'CDI'
         END
       )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP CONSTRAINT "chk_fixed_income_rate_shape"`,
    );

    // O `down` RECUSA se houver aplicação INDEXED, em vez de resolver o
    // impasse em silêncio. Reverter exige `contractedRate` NOT NULL de
    // volta, e uma linha INDEXED não tem taxa efetiva: as saídas seriam
    // INVENTAR uma (chute com aparência de contrato) ou apagar a
    // aplicação. Reverter é operação de desenvolvimento, e desenvolvimento
    // com CDB indexado dentro precisa decidir o que fazer com ele.
    await queryRunner.query(
      `DO $$ BEGIN
         IF EXISTS (SELECT 1 FROM "fixed_income_applications" WHERE "rateMode" = 'INDEXED') THEN
           RAISE EXCEPTION 'Existe aplicação com rateMode INDEXED: reverter exigiria inventar uma taxa efetiva que nunca foi contratada. Converta ou apague essas aplicações antes de reverter.';
         END IF;
       END $$`,
    );

    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP COLUMN "indexPercentage"`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" DROP COLUMN "rateMode"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."fixed_income_applications_ratemode_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "fixed_income_applications" ALTER COLUMN "contractedRate" SET NOT NULL`,
    );

    // A série é cache reconstruível: derrubá-la não perde dado, custa uma
    // chamada HTTP na próxima leitura.
    await queryRunner.query(`DROP TABLE "index_rate_coverage"`);
    await queryRunner.query(
      `DROP TYPE "public"."index_rate_coverage_indextype_enum"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_index_rates_index_date"`);
    await queryRunner.query(`DROP TABLE "index_rates"`);
    await queryRunner.query(`DROP TYPE "public"."index_rates_indextype_enum"`);
  }
}
