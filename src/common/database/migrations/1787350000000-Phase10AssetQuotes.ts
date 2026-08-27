import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cotação de ação brasileira (market-data, bloco B).
 *
 * ADITIVA: uma tabela nova, e nada existente é tocado. Nenhuma coluna
 * muda de tipo, nenhuma constraint nova recai sobre linha já gravada. A
 * janela fica do lado seguro — código à frente do schema quebraria só a
 * feature nova, e o `start:render` fecha isso no boot.
 *
 * **NÃO HÁ ENUM NOVO AQUI**, e a ausência está escrita de propósito: a
 * armadilha do Bloco 4a (`ALTER TYPE ... ADD VALUE` não pode ser usado na
 * mesma transação) não se aplica porque `asset_quotes` não tem nenhuma
 * coluna de tipo enumerado — conferido no schema gerado pelas entities. É
 * o tipo de coisa que se procura e não se acha, e registrar que se
 * procurou poupa a próxima pessoa de procurar de novo.
 *
 * ---
 * `DROP TABLE IF EXISTS` ANTES DE CRIAR, E AQUI ISSO É SEGURO
 *
 * Parece agressivo numa migration aditiva, e seria — se a tabela
 * guardasse dado. Ela guarda CACHE: a última cotação conhecida de cada
 * ticker, que a próxima leitura busca de novo no provedor. Derrubá-la
 * custa uma chamada HTTP, não perde histórico (não há histórico: é uma
 * linha por ticker, por decisão registrada na entity).
 *
 * O que isso protege: um banco onde alguém rodou `synchronize` local já
 * tem `asset_quotes`, e um `CREATE TABLE` seco falharia. Migration que
 * falha derruba o `start:render` INTEIRO — indisponibilidade total, não
 * uma rota a menos. Entre "recriar um cache" e "não subir a API", a
 * escolha não é difícil.
 *
 * ---
 * A TABELA NÃO TEM `userId`, E NÃO TEM FK PARA `assets`
 *
 * As duas ausências são deliberadas e estão explicadas no docblock da
 * entity. Em resumo: o preço da PETR4 não pertence a ninguém, e amarrar
 * uma cotação global a uma linha de `assets` (que é POR USUÁRIO)
 * devolveria o problema pela porta dos fundos. A ligação é o TICKER, e a
 * unique sobre ele é o que garante uma linha por papel.
 *
 * É a segunda exceção à convenção multi-tenant do projeto, depois de
 * `index_rates`. Quem varrer o schema procurando tabela sem `userId` vai
 * achar estas duas, e as duas dizem por quê.
 */
export class Phase10AssetQuotes1787350000000 implements MigrationInterface {
  name = 'Phase10AssetQuotes1787350000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "asset_quotes" CASCADE`);

    await queryRunner.query(
      `CREATE TABLE "asset_quotes" (
         "id" integer NOT NULL,
         "ticker" character varying(20) NOT NULL,
         "price" numeric(18,8) NOT NULL,
         "currency" character(3) NOT NULL,
         "quotedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
         "fetchedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
         "source" character varying(40) NOT NULL
       )`,
    );
    await queryRunner.query(
      `CREATE SEQUENCE "asset_quotes_id_seq" AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1`,
    );
    await queryRunner.query(
      `ALTER SEQUENCE "asset_quotes_id_seq" OWNED BY "asset_quotes"."id"`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY "asset_quotes" ALTER COLUMN "id" SET DEFAULT nextval('"asset_quotes_id_seq"'::regclass)`,
    );
    // O nome da PK é o que o TypeORM gera a partir das entities. Mantê-lo
    // idêntico é o que faz `migration:generate` sair vazio depois desta
    // migration — a prova de que entities e schema concordam.
    await queryRunner.query(
      `ALTER TABLE ONLY "asset_quotes" ADD CONSTRAINT "PK_7c02689734fe26a1ebec9e20ec1" PRIMARY KEY ("id")`,
    );
    // UMA linha por ticker. É esta unique que sustenta o `upsert`
    // (`ON CONFLICT`) do QuoteService: sem ela, duas leituras simultâneas
    // — dashboard e portfólio, por exemplo — empilhariam cotações
    // duplicadas do mesmo papel.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_asset_quotes_ticker" ON "asset_quotes" USING btree ("ticker")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Sem recusa e sem aviso, ao contrário dos `down` do cartão e do CDI
    // indexado: aqui não há dado do usuário a proteger. A tabela é cache
    // reconstruível de dado público, e reverter só significa que a
    // próxima leitura de portfólio sai a custo, declarada — que é o mesmo
    // caminho de quando o provedor está fora do ar.
    //
    // A sequence cai junto pelo `OWNED BY`, e o índice único cai com a
    // tabela.
    await queryRunner.query(`DROP TABLE IF EXISTS "asset_quotes" CASCADE`);
  }
}
