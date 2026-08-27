import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Troca de uuid por INTEIRO SEQUENCIAL em todas as chaves — 15 tabelas,
 * 40 colunas.
 *
 * ---
 * POR QUE RECRIAR, E NÃO CONVERTER
 *
 * Converter uuid -> int com dado dentro exigiria mapear tabela por tabela
 * em ordem topológica mantendo as FKs coerentes durante a transição:
 * caro, demorado e com risco real de deixar vínculo apontando para o
 * registro errado. Com o banco zerado por decisão do dono, nada disso se
 * paga — o schema é recriado do zero, que é menor, legível e sem estado
 * intermediário.
 *
 * **ESTA MIGRATION APAGA TODAS AS TABELAS DE DADO.** Não é efeito
 * colateral, é o que foi decidido. Ela roda no boot pelo `start:render`,
 * então subir este commit zera o banco de produção.
 *
 * ---
 * `DROP TABLE IF EXISTS` COBRE OS DOIS CAMINHOS
 *
 * Se o banco for limpo derrubando o schema inteiro (inclusive a tabela
 * `migrations`), no próximo boot as 22 anteriores rodam do zero e esta
 * encontra as tabelas recém-criadas por elas. Se o banco for mantido, ela
 * encontra as tabelas antigas. Sem o `IF EXISTS` um dos dois caminhos
 * quebraria o boot. Os ENUMS são derrubados à parte: `DROP TABLE` não
 * derruba tipo, e o `CREATE TYPE` seguinte falharia com "already exists".
 *
 * ---
 * COMO O CORPO FOI GERADO
 *
 * `pg_dump --schema-only` sobre um banco criado pelo `synchronize` do
 * TypeORM a partir das entities — é o schema que as entities descrevem,
 * não uma transcrição à mão. A prova de que os dois concordam é
 * `migration:generate` sair VAZIO depois desta migration. (Contra o
 * schema anterior, o mesmo comando propunha 380 statements: as migrations
 * escritas à mão tinham divergido bastante das entities.)
 *
 * ---
 * O QUE QUASE SUMIU EM SILÊNCIO: OS TRÊS CHECK
 *
 * Eles nasceram como SQL cru nas migrations anteriores e não existiam
 * como decorator em entity nenhuma — então o primeiro dump veio SEM eles,
 * e recriar o schema teria apagado a forma da transferência
 * (`chk_transactions_transfer_shape`), a do cartão
 * (`chk_accounts_credit_card_shape`) e a do modo de taxa
 * (`chk_fixed_income_rate_shape`) sem nada acusando, deixando os 17
 * testes de constraint como única testemunha.
 *
 * A correção foi na ORIGEM, não aqui: as três entities ganharam `@Check`
 * com o mesmo nome e a mesma expressão (copiada de
 * `pg_get_constraintdef`, não reescrita de memória). Agora a garantia
 * viaja com o modelo e qualquer recriação futura a leva junto.
 *
 * O MESMO susto, de novo, com as FKs de importação: `importBatchId` em
 * `assets`, `custodians` e `operations` tinha FK `ON DELETE SET NULL` e
 * índice criados em SQL cru no Bloco 3d, e nenhuma relação na entity —
 * então o primeiro dump veio sem os três. Foram declarados como
 * `@ManyToOne` + `@Index`, e o diff de inventário entre o schema antigo e
 * o novo é o que pegou a perda: comparar índice a índice e FK a FK, em
 * vez de confiar no dump.
 *
 * ---
 * O `down` É O ESPELHO, e também APAGA TUDO
 *
 * Recria o schema uuid inteiro, gerado do mesmo jeito a partir de um
 * banco com as 22 migrations aplicadas. Reverter não devolve dado nenhum:
 * não havia dado quando isto foi escrito, e não há como inventar uuid
 * para linha que nasceu com id inteiro. Existe para que o ciclo
 * up/down/up seja verificável, que é como toda migration deste projeto é
 * medida.
 */
export class Phase9IntegerIds1787340000000 implements MigrationInterface {
  name = 'Phase9IntegerIds1787340000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "transactions" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "budgets" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "operations" CASCADE`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS "fixed_income_applications" CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "patrimony_snapshots" CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "tax_monthly_assessments" CASCADE`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "import_batches" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "assets" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "custodians" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "categories" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "accounts" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "refresh_tokens" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "index_rates" CASCADE`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS "index_rate_coverage" CASCADE`,
    );
    // Enum não cai com a tabela: `DROP TABLE` não derruba tipo. Sem isto,
    // o `CREATE TYPE` seguinte falharia com "already exists" — e migration
    // que falha derruba o boot inteiro, não só a feature.
    await queryRunner.query(
      `DO $$ DECLARE t record; BEGIN
         FOR t IN SELECT typname FROM pg_type WHERE typtype = 'e' AND typnamespace = 'public'::regnamespace LOOP
           EXECUTE format('DROP TYPE IF EXISTS public.%I CASCADE', t.typname);
         END LOOP;
       END $$`,
    );

    await queryRunner.query(`CREATE TYPE public.accounts_type_enum AS ENUM (
    'CHECKING',
    'SAVINGS',
    'CASH',
    'CREDIT_CARD'
)`);
    await queryRunner.query(`CREATE TYPE public.assets_class_enum AS ENUM (
    'ACAO',
    'BDR',
    'CRIPTO',
    'RENDA_FIXA'
)`);
    await queryRunner.query(`CREATE TYPE public.categories_type_enum AS ENUM (
    'INCOME',
    'EXPENSE'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_indextype_enum AS ENUM (
    'CDI',
    'IPCA',
    'PREFIXADO'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_papertype_enum AS ENUM (
    'CDB',
    'LCI',
    'LCA'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_ratemode_enum AS ENUM (
    'RESOLVED',
    'INDEXED'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_status_enum AS ENUM (
    'ATIVA',
    'RESGATADA'
)`);
    await queryRunner.query(`CREATE TYPE public.import_batches_source_enum AS ENUM (
    'B3_NEGOTIATION'
)`);
    await queryRunner.query(`CREATE TYPE public.index_rate_coverage_indextype_enum AS ENUM (
    'CDI'
)`);
    await queryRunner.query(`CREATE TYPE public.index_rates_indextype_enum AS ENUM (
    'CDI'
)`);
    await queryRunner.query(`CREATE TYPE public.operations_type_enum AS ENUM (
    'BUY',
    'SELL',
    'SPLIT',
    'REVERSE_SPLIT',
    'BONUS',
    'DIVIDEND',
    'JCP'
)`);
    await queryRunner.query(`CREATE TYPE public.patrimony_snapshots_assetclass_enum AS ENUM (
    'ACAO',
    'BDR',
    'CRIPTO',
    'RENDA_FIXA'
)`);
    await queryRunner.query(`CREATE TYPE public.patrimony_snapshots_basis_enum AS ENUM (
    'COST',
    'MARKET'
)`);
    await queryRunner.query(`CREATE TYPE public.tax_monthly_assessments_assetclass_enum AS ENUM (
    'ACOES',
    'CRYPTO'
)`);
    await queryRunner.query(`CREATE TYPE public.tax_monthly_assessments_modality_enum AS ENUM (
    'SWING',
    'DAY',
    'UNIFIED'
)`);
    await queryRunner.query(`CREATE TYPE public.transactions_status_enum AS ENUM (
    'PENDING',
    'PAID',
    'CANCELED'
)`);
    await queryRunner.query(`CREATE TYPE public.transactions_type_enum AS ENUM (
    'INCOME',
    'EXPENSE',
    'TRANSFER'
)`);
    await queryRunner.query(`CREATE TABLE public.accounts (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    name character varying(80) NOT NULL,
    type public.accounts_type_enum NOT NULL,
    "closingDay" integer,
    "dueDay" integer,
    "initialBalance" numeric(18,2) NOT NULL,
    "initialDate" date NOT NULL,
    "archivedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    CONSTRAINT chk_accounts_credit_card_shape CHECK (
CASE
    WHEN (type = 'CREDIT_CARD'::public.accounts_type_enum) THEN (("closingDay" IS NOT NULL) AND ("dueDay" IS NOT NULL) AND (("closingDay" >= 1) AND ("closingDay" <= 31)) AND (("dueDay" >= 1) AND ("dueDay" <= 31)))
    ELSE (("closingDay" IS NULL) AND ("dueDay" IS NULL))
END)
)`);
    await queryRunner.query(`CREATE SEQUENCE public.accounts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.accounts_id_seq OWNED BY public.accounts.id`,
    );
    await queryRunner.query(`CREATE TABLE public.assets (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    ticker character varying(20) NOT NULL,
    name character varying(120) NOT NULL,
    class public.assets_class_enum NOT NULL,
    currency character(3) NOT NULL,
    "importBatchId" integer,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone
)`);
    await queryRunner.query(`CREATE SEQUENCE public.assets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.assets_id_seq OWNED BY public.assets.id`,
    );
    await queryRunner.query(`CREATE TABLE public.budgets (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "categoryId" integer NOT NULL,
    "referenceMonth" date NOT NULL,
    "limitAmount" numeric(18,2) NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE SEQUENCE public.budgets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.budgets_id_seq OWNED BY public.budgets.id`,
    );
    await queryRunner.query(`CREATE TABLE public.categories (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    name character varying(80) NOT NULL,
    type public.categories_type_enum NOT NULL,
    color character varying(7),
    icon character varying(40),
    "isDefault" boolean DEFAULT false NOT NULL,
    "archivedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone
)`);
    await queryRunner.query(`CREATE SEQUENCE public.categories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.categories_id_seq OWNED BY public.categories.id`,
    );
    await queryRunner.query(`CREATE TABLE public.custodians (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    name character varying(80) NOT NULL,
    "importBatchId" integer,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone
)`);
    await queryRunner.query(`CREATE SEQUENCE public.custodians_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.custodians_id_seq OWNED BY public.custodians.id`,
    );
    await queryRunner.query(`CREATE TABLE public.fixed_income_applications (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "custodianId" integer NOT NULL,
    "paperType" public.fixed_income_applications_papertype_enum NOT NULL,
    "indexType" public.fixed_income_applications_indextype_enum NOT NULL,
    "rateMode" public.fixed_income_applications_ratemode_enum DEFAULT 'RESOLVED'::public.fixed_income_applications_ratemode_enum NOT NULL,
    "contractedRate" numeric(7,4),
    "indexPercentage" numeric(7,4),
    principal numeric(18,2) NOT NULL,
    "applicationDate" date NOT NULL,
    status public.fixed_income_applications_status_enum DEFAULT 'ATIVA'::public.fixed_income_applications_status_enum NOT NULL,
    "redemptionDate" date,
    "grossRedemptionValue" numeric(18,2),
    "iofWithheld" numeric(18,2),
    "irWithheld" numeric(18,2),
    "netRedemptionValue" numeric(18,2),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    CONSTRAINT chk_fixed_income_rate_shape CHECK (
CASE
    WHEN ("rateMode" = 'RESOLVED'::public.fixed_income_applications_ratemode_enum) THEN (("contractedRate" IS NOT NULL) AND ("indexPercentage" IS NULL))
    ELSE (("contractedRate" IS NULL) AND ("indexPercentage" IS NOT NULL) AND ("indexType" = 'CDI'::public.fixed_income_applications_indextype_enum))
END)
)`);
    await queryRunner.query(`CREATE SEQUENCE public.fixed_income_applications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.fixed_income_applications_id_seq OWNED BY public.fixed_income_applications.id`,
    );
    await queryRunner.query(`CREATE TABLE public.import_batches (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    source public.import_batches_source_enum NOT NULL,
    "fileName" character varying(260) NOT NULL,
    "fileHash" character(64) NOT NULL,
    "rowCount" integer NOT NULL,
    "operationCount" integer NOT NULL,
    "undoneAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE SEQUENCE public.import_batches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.import_batches_id_seq OWNED BY public.import_batches.id`,
    );
    await queryRunner.query(`CREATE TABLE public.index_rate_coverage (
    "indexType" public.index_rate_coverage_indextype_enum NOT NULL,
    "coveredFrom" date NOT NULL,
    "coveredThrough" date NOT NULL,
    "fetchedAt" timestamp with time zone NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.index_rates (
    id integer NOT NULL,
    "indexType" public.index_rates_indextype_enum NOT NULL,
    "referenceDate" date NOT NULL,
    "dailyRate" numeric(12,8) NOT NULL,
    source character varying(40) NOT NULL,
    "fetchedAt" timestamp with time zone NOT NULL
)`);
    await queryRunner.query(`CREATE SEQUENCE public.index_rates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.index_rates_id_seq OWNED BY public.index_rates.id`,
    );
    await queryRunner.query(`CREATE TABLE public.operations (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "assetId" integer NOT NULL,
    "custodianId" integer NOT NULL,
    type public.operations_type_enum NOT NULL,
    "operationDate" date NOT NULL,
    quantity numeric(24,8),
    "unitPrice" numeric(18,8),
    fees numeric(18,2),
    "splitRatioFrom" integer,
    "splitRatioTo" integer,
    "bonusQuantity" numeric(24,8),
    "bonusCostValue" numeric(18,2),
    "totalAmount" numeric(18,2),
    notes character varying(500),
    "importBatchId" integer,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone
)`);
    await queryRunner.query(`CREATE SEQUENCE public.operations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.operations_id_seq OWNED BY public.operations.id`,
    );
    await queryRunner.query(`CREATE TABLE public.patrimony_snapshots (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "referenceMonth" date NOT NULL,
    basis public.patrimony_snapshots_basis_enum NOT NULL,
    "assetClass" public.patrimony_snapshots_assetclass_enum NOT NULL,
    value numeric(18,2) NOT NULL,
    "capturedAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE SEQUENCE public.patrimony_snapshots_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.patrimony_snapshots_id_seq OWNED BY public.patrimony_snapshots.id`,
    );
    await queryRunner.query(`CREATE TABLE public.refresh_tokens (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "tokenHash" character varying(64) NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "revokedAt" timestamp with time zone,
    "replacedByTokenId" integer,
    "userAgent" character varying(255),
    ip character varying(64),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE SEQUENCE public.refresh_tokens_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.refresh_tokens_id_seq OWNED BY public.refresh_tokens.id`,
    );
    await queryRunner.query(`CREATE TABLE public.tax_monthly_assessments (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "referenceMonth" date NOT NULL,
    "assetClass" public.tax_monthly_assessments_assetclass_enum NOT NULL,
    modality public.tax_monthly_assessments_modality_enum NOT NULL,
    "totalSold" numeric(18,2) NOT NULL,
    "grossResult" numeric(18,2) NOT NULL,
    "isExempt" boolean DEFAULT false NOT NULL,
    "lossCarriedForward" numeric(18,2) NOT NULL,
    "taxableGain" numeric(18,2) NOT NULL,
    "taxDue" numeric(18,2) NOT NULL,
    "lossCarriedToNextMonth" numeric(18,2) NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE SEQUENCE public.tax_monthly_assessments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.tax_monthly_assessments_id_seq OWNED BY public.tax_monthly_assessments.id`,
    );
    await queryRunner.query(`CREATE TABLE public.transactions (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    type public.transactions_type_enum NOT NULL,
    status public.transactions_status_enum DEFAULT 'PENDING'::public.transactions_status_enum NOT NULL,
    amount numeric(18,2) NOT NULL,
    description character varying(160) NOT NULL,
    "categoryId" integer,
    "categoryNameSnapshot" character varying(80),
    "accountId" integer,
    "destinationAccountId" integer,
    "operationId" integer,
    "competenceDate" date NOT NULL,
    "dueDate" date NOT NULL,
    "paidAt" timestamp with time zone,
    "parentTransactionId" integer,
    "installmentNumber" integer DEFAULT 1 NOT NULL,
    "installmentTotal" integer DEFAULT 1 NOT NULL,
    "installmentPlanAmount" numeric(18,2),
    notes character varying(500),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    CONSTRAINT chk_transactions_transfer_shape CHECK (
CASE
    WHEN (type = 'TRANSFER'::public.transactions_type_enum) THEN (("categoryId" IS NULL) AND ("categoryNameSnapshot" IS NULL) AND ((("operationId" IS NULL) AND ("accountId" IS NOT NULL) AND ("destinationAccountId" IS NOT NULL) AND ("destinationAccountId" <> "accountId")) OR (("operationId" IS NOT NULL) AND (("accountId" IS NULL) <> ("destinationAccountId" IS NULL)))))
    ELSE (("destinationAccountId" IS NULL) AND ("operationId" IS NULL) AND ("accountId" IS NOT NULL) AND ("categoryNameSnapshot" IS NOT NULL))
END)
)`);
    await queryRunner.query(`CREATE SEQUENCE public.transactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.transactions_id_seq OWNED BY public.transactions.id`,
    );
    await queryRunner.query(`CREATE TABLE public.users (
    id integer NOT NULL,
    email character varying(255) NOT NULL,
    "passwordHash" character varying(72) NOT NULL,
    name character varying(120) NOT NULL,
    "baseCurrency" character(3) DEFAULT 'BRL'::bpchar NOT NULL,
    timezone character varying(64) DEFAULT 'America/Sao_Paulo'::character varying NOT NULL,
    "emailVerifiedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone
)`);
    await queryRunner.query(`CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1`);
    await queryRunner.query(
      `ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.accounts ALTER COLUMN id SET DEFAULT nextval('public.accounts_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.assets ALTER COLUMN id SET DEFAULT nextval('public.assets_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.budgets ALTER COLUMN id SET DEFAULT nextval('public.budgets_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.categories ALTER COLUMN id SET DEFAULT nextval('public.categories_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.custodians ALTER COLUMN id SET DEFAULT nextval('public.custodians_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.fixed_income_applications ALTER COLUMN id SET DEFAULT nextval('public.fixed_income_applications_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.import_batches ALTER COLUMN id SET DEFAULT nextval('public.import_batches_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.index_rates ALTER COLUMN id SET DEFAULT nextval('public.index_rates_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.operations ALTER COLUMN id SET DEFAULT nextval('public.operations_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.patrimony_snapshots ALTER COLUMN id SET DEFAULT nextval('public.patrimony_snapshots_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.refresh_tokens ALTER COLUMN id SET DEFAULT nextval('public.refresh_tokens_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.tax_monthly_assessments ALTER COLUMN id SET DEFAULT nextval('public.tax_monthly_assessments_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.transactions ALTER COLUMN id SET DEFAULT nextval('public.transactions_id_seq'::regclass)`,
    );
    await queryRunner.query(
      `ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass)`,
    );
    await queryRunner.query(`ALTER TABLE ONLY public.categories
    ADD CONSTRAINT "PK_24dbc6126a28ff948da33e97d3b" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.patrimony_snapshots
    ADD CONSTRAINT "PK_3df6abce92c50ab7868aefee013" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.custodians
    ADD CONSTRAINT "PK_3f24b16cec05a0df34f31dbafe1" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT "PK_5a7a02c20412299d198e097a8fe" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.index_rates
    ADD CONSTRAINT "PK_5e36620d06419d9d74e844473b9" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT "PK_6162597a2576c03e04bb2c1a2dd" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "PK_7b62d84d6f9912b975987165856" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT "PK_7d8bee0204106019488c4c50ffa" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.index_rate_coverage
    ADD CONSTRAINT "PK_85dff88b3678aa5fcdb746a2df2" PRIMARY KEY ("indexType")`);
    await queryRunner.query(`ALTER TABLE ONLY public.budgets
    ADD CONSTRAINT "PK_9c8a51748f82387644b773da482" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.tax_monthly_assessments
    ADD CONSTRAINT "PK_9cbc8f0fff34ba8827b135097eb" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.fixed_income_applications
    ADD CONSTRAINT "PK_a18c428f7a7d38cd1a52256d732" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "PK_a219afd8dd77ed80f5a862f1db9" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.users
    ADD CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.assets
    ADD CONSTRAINT "PK_da96729a8b113377cfb6a62439c" PRIMARY KEY (id)`);
    await queryRunner.query(
      `CREATE INDEX ix_assets_import_batch ON public.assets USING btree ("importBatchId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_custodians_import_batch ON public.custodians USING btree ("importBatchId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_fixed_income_user_status ON public.fixed_income_applications USING btree ("userId", status)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_op_position ON public.operations USING btree ("userId", "assetId", "custodianId", "operationDate")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_operations_import_batch ON public.operations USING btree ("importBatchId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_refresh_tokens_user ON public.refresh_tokens USING btree ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_parent ON public.transactions USING btree ("parentTransactionId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_account ON public.transactions USING btree ("userId", "accountId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_competence ON public.transactions USING btree ("userId", "competenceDate")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_destination_account ON public.transactions USING btree ("userId", "destinationAccountId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_status_due ON public.transactions USING btree ("userId", status, "dueDate")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_accounts_user_name ON public.accounts USING btree ("userId", name) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_assets_user_ticker_class ON public.assets USING btree ("userId", ticker, class) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_budget_user_cat_month ON public.budgets USING btree ("userId", "categoryId", "referenceMonth")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_categories_user_name_type ON public.categories USING btree ("userId", name, type) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_custodians_user_name ON public.custodians USING btree ("userId", name) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_import_batches_file ON public.import_batches USING btree ("userId", "fileHash") WHERE ("undoneAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_index_rates_index_date ON public.index_rates USING btree ("indexType", "referenceDate")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_patrimony_snapshot ON public.patrimony_snapshots USING btree ("userId", "referenceMonth", basis, "assetClass")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_refresh_tokens_token_hash ON public.refresh_tokens USING btree ("tokenHash")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_tax_assessment_user_month_class_modality ON public.tax_monthly_assessments USING btree ("userId", "referenceMonth", "assetClass", modality)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_transactions_operation ON public.transactions USING btree ("operationId") WHERE (("operationId" IS NOT NULL) AND ("deletedAt" IS NULL))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_users_email ON public.users USING btree (email)`,
    );
    await queryRunner.query(`ALTER TABLE ONLY public.tax_monthly_assessments
    ADD CONSTRAINT "FK_0a21995c140afca979d3a500ff4" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.categories
    ADD CONSTRAINT "FK_13e8b2a21988bec6fdcbb1fa741" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.custodians
    ADD CONSTRAINT "FK_19aa1e37379a3ed6283defd745a" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "FK_2120212425c06cf59434e1089af" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_26d8aec71ae9efbe468043cd2b9" FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.budgets
    ADD CONSTRAINT "FK_27e688ddf1ff3893b43065899f9" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "FK_293f1ba9756669b7906071ef79e" FOREIGN KEY ("custodianId") REFERENCES public.custodians(id) ON DELETE RESTRICT`);
    await queryRunner.query(`ALTER TABLE ONLY public.fixed_income_applications
    ADD CONSTRAINT "FK_33213de0d14a2040f5cb0172dcc" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT "FK_3aa23c0a6d107393e8b40e3e2a6" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.budgets
    ADD CONSTRAINT "FK_3ece6e1292b7a86ba82145775a7" FOREIGN KEY ("categoryId") REFERENCES public.categories(id) ON DELETE RESTRICT`);
    await queryRunner.query(`ALTER TABLE ONLY public.patrimony_snapshots
    ADD CONSTRAINT "FK_4106e7df4d354b13c033a883a39" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "FK_5c78f55b7eabb90e49611626e3e" FOREIGN KEY ("importBatchId") REFERENCES public.import_batches(id) ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT "FK_610102b60fea1455310ccd299de" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_6bb58f2b6e30cb51a6504599f41" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.assets
    ADD CONSTRAINT "FK_76845bc43427cdf453e20bcb2b0" FOREIGN KEY ("importBatchId") REFERENCES public.import_batches(id) ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_86e965e74f9cc66149cf6c90f64" FOREIGN KEY ("categoryId") REFERENCES public.categories(id) ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE ONLY public.fixed_income_applications
    ADD CONSTRAINT "FK_ab728b032c85e1860e5dde007f9" FOREIGN KEY ("custodianId") REFERENCES public.custodians(id) ON DELETE RESTRICT`);
    await queryRunner.query(`ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT "FK_c5ad7102803c6170805d87c8afa" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_d3e8112cc4d6ffbc5c462f36728" FOREIGN KEY ("parentTransactionId") REFERENCES public.transactions(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.assets
    ADD CONSTRAINT "FK_d8cf9bdec7d2fad0852aec349c1" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_e704cd38335d6b334f2fce8caf9" FOREIGN KEY ("destinationAccountId") REFERENCES public.accounts(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.custodians
    ADD CONSTRAINT "FK_eef37c9050f2c947ef7723b93fe" FOREIGN KEY ("importBatchId") REFERENCES public.import_batches(id) ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "FK_fa37ba26e3c20df47c220da068e" FOREIGN KEY ("assetId") REFERENCES public.assets(id) ON DELETE RESTRICT`);

    // A ÚNICA constraint escrita à mão, e a razão é uma decisão do Bloco
    // 3c: `transactions.operationId` é coluna simples, SEM `@ManyToOne`,
    // para que `Transaction` não importe `Operation`. Sem relação
    // declarada, o `synchronize` não gera esta FK — e ela existe desde
    // aquele bloco.
    //
    // CONSEQUÊNCIA ASSUMIDA: é por causa dela que `migration:generate`
    // propõe UM statement (dropar esta FK) em vez de sair totalmente
    // vazio. Trocar isso por uma relação na entity é decisão de desenho,
    // não ajuste de migração de id.
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD CONSTRAINT "fk_transactions_operation" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "transactions" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "budgets" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "operations" CASCADE`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS "fixed_income_applications" CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "patrimony_snapshots" CASCADE`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "tax_monthly_assessments" CASCADE`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "import_batches" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "assets" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "custodians" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "categories" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "accounts" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "refresh_tokens" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users" CASCADE`);
    await queryRunner.query(`DROP TABLE IF EXISTS "index_rates" CASCADE`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS "index_rate_coverage" CASCADE`,
    );
    // Enum não cai com a tabela: `DROP TABLE` não derruba tipo. Sem isto,
    // o `CREATE TYPE` seguinte falharia com "already exists" — e migration
    // que falha derruba o boot inteiro, não só a feature.
    await queryRunner.query(
      `DO $$ DECLARE t record; BEGIN
         FOR t IN SELECT typname FROM pg_type WHERE typtype = 'e' AND typnamespace = 'public'::regnamespace LOOP
           EXECUTE format('DROP TYPE IF EXISTS public.%I CASCADE', t.typname);
         END LOOP;
       END $$`,
    );

    await queryRunner.query(`CREATE TYPE public.accounts_type_enum AS ENUM (
    'CHECKING',
    'SAVINGS',
    'CASH',
    'CREDIT_CARD'
)`);
    await queryRunner.query(`CREATE TYPE public.assets_class_enum AS ENUM (
    'ACAO',
    'BDR',
    'CRIPTO',
    'RENDA_FIXA'
)`);
    await queryRunner.query(`CREATE TYPE public.categories_type_enum AS ENUM (
    'INCOME',
    'EXPENSE'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_indextype_enum AS ENUM (
    'CDI',
    'IPCA',
    'PREFIXADO'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_papertype_enum AS ENUM (
    'CDB',
    'LCI',
    'LCA'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_ratemode_enum AS ENUM (
    'RESOLVED',
    'INDEXED'
)`);
    await queryRunner.query(`CREATE TYPE public.fixed_income_applications_status_enum AS ENUM (
    'ATIVA',
    'RESGATADA'
)`);
    await queryRunner.query(`CREATE TYPE public.import_batches_source_enum AS ENUM (
    'B3_NEGOTIATION'
)`);
    await queryRunner.query(`CREATE TYPE public.index_rate_coverage_indextype_enum AS ENUM (
    'CDI'
)`);
    await queryRunner.query(`CREATE TYPE public.index_rates_indextype_enum AS ENUM (
    'CDI'
)`);
    await queryRunner.query(`CREATE TYPE public.operations_type_enum AS ENUM (
    'BUY',
    'SELL',
    'SPLIT',
    'REVERSE_SPLIT',
    'BONUS',
    'DIVIDEND',
    'JCP'
)`);
    await queryRunner.query(`CREATE TYPE public.patrimony_snapshots_assetclass_enum AS ENUM (
    'ACAO',
    'BDR',
    'CRIPTO',
    'RENDA_FIXA'
)`);
    await queryRunner.query(`CREATE TYPE public.patrimony_snapshots_basis_enum AS ENUM (
    'COST',
    'MARKET'
)`);
    await queryRunner.query(`CREATE TYPE public.tax_monthly_assessments_assetclass_enum AS ENUM (
    'ACOES',
    'CRYPTO'
)`);
    await queryRunner.query(`CREATE TYPE public.tax_monthly_assessments_modality_enum AS ENUM (
    'SWING',
    'DAY',
    'UNIFIED'
)`);
    await queryRunner.query(`CREATE TYPE public.transactions_status_enum AS ENUM (
    'PENDING',
    'PAID',
    'CANCELED'
)`);
    await queryRunner.query(`CREATE TYPE public.transactions_type_enum AS ENUM (
    'INCOME',
    'EXPENSE',
    'TRANSFER'
)`);
    await queryRunner.query(`CREATE TABLE public.accounts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    name character varying(80) NOT NULL,
    type public.accounts_type_enum NOT NULL,
    "initialBalance" numeric(18,2) NOT NULL,
    "initialDate" date NOT NULL,
    "archivedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    "closingDay" integer,
    "dueDay" integer,
    CONSTRAINT chk_accounts_credit_card_shape CHECK (
CASE
    WHEN (type = 'CREDIT_CARD'::public.accounts_type_enum) THEN (("closingDay" IS NOT NULL) AND ("dueDay" IS NOT NULL) AND (("closingDay" >= 1) AND ("closingDay" <= 31)) AND (("dueDay" >= 1) AND ("dueDay" <= 31)))
    ELSE (("closingDay" IS NULL) AND ("dueDay" IS NULL))
END)
)`);
    await queryRunner.query(`CREATE TABLE public.assets (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    ticker character varying(20) NOT NULL,
    name character varying(120) NOT NULL,
    class public.assets_class_enum NOT NULL,
    currency character(3) NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    "importBatchId" uuid
)`);
    await queryRunner.query(`CREATE TABLE public.budgets (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "categoryId" uuid NOT NULL,
    "referenceMonth" date NOT NULL,
    "limitAmount" numeric(18,2) NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.categories (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    name character varying(80) NOT NULL,
    type public.categories_type_enum NOT NULL,
    color character varying(7),
    icon character varying(40),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    "isDefault" boolean DEFAULT false NOT NULL,
    "archivedAt" timestamp with time zone
)`);
    await queryRunner.query(`CREATE TABLE public.custodians (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    name character varying(80) NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    "importBatchId" uuid
)`);
    await queryRunner.query(`CREATE TABLE public.fixed_income_applications (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "custodianId" uuid NOT NULL,
    "paperType" public.fixed_income_applications_papertype_enum NOT NULL,
    "indexType" public.fixed_income_applications_indextype_enum NOT NULL,
    "contractedRate" numeric(7,4),
    principal numeric(18,2) NOT NULL,
    "applicationDate" date NOT NULL,
    status public.fixed_income_applications_status_enum DEFAULT 'ATIVA'::public.fixed_income_applications_status_enum NOT NULL,
    "redemptionDate" date,
    "grossRedemptionValue" numeric(18,2),
    "iofWithheld" numeric(18,2),
    "irWithheld" numeric(18,2),
    "netRedemptionValue" numeric(18,2),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    "rateMode" public.fixed_income_applications_ratemode_enum DEFAULT 'RESOLVED'::public.fixed_income_applications_ratemode_enum NOT NULL,
    "indexPercentage" numeric(7,4),
    CONSTRAINT chk_fixed_income_rate_shape CHECK (
CASE
    WHEN ("rateMode" = 'RESOLVED'::public.fixed_income_applications_ratemode_enum) THEN (("contractedRate" IS NOT NULL) AND ("indexPercentage" IS NULL))
    ELSE (("contractedRate" IS NULL) AND ("indexPercentage" IS NOT NULL) AND ("indexType" = 'CDI'::public.fixed_income_applications_indextype_enum))
END)
)`);
    await queryRunner.query(`CREATE TABLE public.import_batches (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    source public.import_batches_source_enum NOT NULL,
    "fileName" character varying(260) NOT NULL,
    "fileHash" character(64) NOT NULL,
    "rowCount" integer NOT NULL,
    "operationCount" integer NOT NULL,
    "undoneAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.index_rate_coverage (
    "indexType" public.index_rate_coverage_indextype_enum NOT NULL,
    "coveredFrom" date NOT NULL,
    "coveredThrough" date NOT NULL,
    "fetchedAt" timestamp with time zone NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.index_rates (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "indexType" public.index_rates_indextype_enum NOT NULL,
    "referenceDate" date NOT NULL,
    "dailyRate" numeric(12,8) NOT NULL,
    source character varying(40) NOT NULL,
    "fetchedAt" timestamp with time zone NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.operations (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "assetId" uuid NOT NULL,
    "custodianId" uuid NOT NULL,
    type public.operations_type_enum NOT NULL,
    "operationDate" date NOT NULL,
    quantity numeric(24,8),
    "unitPrice" numeric(18,8),
    fees numeric(18,2),
    "splitRatioFrom" integer,
    "splitRatioTo" integer,
    "bonusQuantity" numeric(24,8),
    "bonusCostValue" numeric(18,2),
    "totalAmount" numeric(18,2),
    notes character varying(500),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    "importBatchId" uuid
)`);
    await queryRunner.query(`CREATE TABLE public.patrimony_snapshots (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "referenceMonth" date NOT NULL,
    basis public.patrimony_snapshots_basis_enum NOT NULL,
    "assetClass" public.patrimony_snapshots_assetclass_enum NOT NULL,
    value numeric(18,2) NOT NULL,
    "capturedAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.refresh_tokens (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "tokenHash" character varying(64) NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "revokedAt" timestamp with time zone,
    "replacedByTokenId" uuid,
    "userAgent" character varying(255),
    ip character varying(64),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.tax_monthly_assessments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "referenceMonth" date NOT NULL,
    "assetClass" public.tax_monthly_assessments_assetclass_enum NOT NULL,
    modality public.tax_monthly_assessments_modality_enum NOT NULL,
    "totalSold" numeric(18,2) NOT NULL,
    "grossResult" numeric(18,2) NOT NULL,
    "isExempt" boolean DEFAULT false NOT NULL,
    "lossCarriedForward" numeric(18,2) NOT NULL,
    "taxableGain" numeric(18,2) NOT NULL,
    "taxDue" numeric(18,2) NOT NULL,
    "lossCarriedToNextMonth" numeric(18,2) NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
)`);
    await queryRunner.query(`CREATE TABLE public.transactions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    type public.transactions_type_enum NOT NULL,
    status public.transactions_status_enum DEFAULT 'PENDING'::public.transactions_status_enum NOT NULL,
    amount numeric(18,2) NOT NULL,
    description character varying(160) NOT NULL,
    "categoryId" uuid,
    "categoryNameSnapshot" character varying(80),
    "competenceDate" date NOT NULL,
    "dueDate" date NOT NULL,
    "paidAt" timestamp with time zone,
    "parentTransactionId" uuid,
    "installmentNumber" integer DEFAULT 1 NOT NULL,
    "installmentTotal" integer DEFAULT 1 NOT NULL,
    "installmentPlanAmount" numeric(18,2),
    notes character varying(500),
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone,
    "accountId" uuid,
    "destinationAccountId" uuid,
    "operationId" uuid,
    CONSTRAINT chk_transactions_transfer_shape CHECK (
CASE
    WHEN (type = 'TRANSFER'::public.transactions_type_enum) THEN (("categoryId" IS NULL) AND ("categoryNameSnapshot" IS NULL) AND ((("operationId" IS NULL) AND ("accountId" IS NOT NULL) AND ("destinationAccountId" IS NOT NULL) AND ("destinationAccountId" <> "accountId")) OR (("operationId" IS NOT NULL) AND (("accountId" IS NULL) <> ("destinationAccountId" IS NULL)))))
    ELSE (("destinationAccountId" IS NULL) AND ("operationId" IS NULL) AND ("accountId" IS NOT NULL) AND ("categoryNameSnapshot" IS NOT NULL))
END)
)`);
    await queryRunner.query(`CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    email character varying(255) NOT NULL,
    "passwordHash" character varying(72) NOT NULL,
    name character varying(120) NOT NULL,
    "baseCurrency" character(3) DEFAULT 'BRL'::bpchar NOT NULL,
    timezone character varying(64) DEFAULT 'America/Sao_Paulo'::character varying NOT NULL,
    "emailVerifiedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "deletedAt" timestamp with time zone
)`);
    await queryRunner.query(`ALTER TABLE ONLY public.patrimony_snapshots
    ADD CONSTRAINT "PK_1e2f3a4b5c6d7e8f9a0b1c2d3e4" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.categories
    ADD CONSTRAINT "PK_24dbc6126a28ff948da33e97d3b" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.custodians
    ADD CONSTRAINT "PK_3f24b16cec05a0df34f31dbafe1" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT "PK_5a7a02c20412299d198e097a8fe" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "PK_7b62d84d6f9912b975987165856" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT "PK_7d8bee0204106019488c4c50ffa" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.budgets
    ADD CONSTRAINT "PK_9c8a51748f82387644b773da482" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT "PK_9c8f2a7b1d3e4f5a6b7c8d9e0f1" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.tax_monthly_assessments
    ADD CONSTRAINT "PK_9cbc8f0fff34ba8827b135097eb" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.fixed_income_applications
    ADD CONSTRAINT "PK_a18c428f7a7d38cd1a52256d732" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "PK_a219afd8dd77ed80f5a862f1db9" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.users
    ADD CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.assets
    ADD CONSTRAINT "PK_da96729a8b113377cfb6a62439c" PRIMARY KEY (id)`);
    await queryRunner.query(`ALTER TABLE ONLY public.index_rate_coverage
    ADD CONSTRAINT "PK_index_rate_coverage" PRIMARY KEY ("indexType")`);
    await queryRunner.query(`ALTER TABLE ONLY public.index_rates
    ADD CONSTRAINT "PK_index_rates" PRIMARY KEY (id)`);
    await queryRunner.query(
      `CREATE INDEX ix_assets_import_batch ON public.assets USING btree ("importBatchId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_custodians_import_batch ON public.custodians USING btree ("importBatchId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_fixed_income_user_status ON public.fixed_income_applications USING btree ("userId", status)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_op_position ON public.operations USING btree ("userId", "assetId", "custodianId", "operationDate")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_operations_import_batch ON public.operations USING btree ("importBatchId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_refresh_tokens_user ON public.refresh_tokens USING btree ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_parent ON public.transactions USING btree ("parentTransactionId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_account ON public.transactions USING btree ("userId", "accountId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_competence ON public.transactions USING btree ("userId", "competenceDate")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_destination_account ON public.transactions USING btree ("userId", "destinationAccountId")`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_tx_user_status_due ON public.transactions USING btree ("userId", status, "dueDate")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_accounts_user_name ON public.accounts USING btree ("userId", name) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_assets_user_ticker_class ON public.assets USING btree ("userId", ticker, class) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_budget_user_cat_month ON public.budgets USING btree ("userId", "categoryId", "referenceMonth")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_categories_user_name_type ON public.categories USING btree ("userId", name, type) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_custodians_user_name ON public.custodians USING btree ("userId", name) WHERE ("deletedAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_import_batches_file ON public.import_batches USING btree ("userId", "fileHash") WHERE ("undoneAt" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_index_rates_index_date ON public.index_rates USING btree ("indexType", "referenceDate")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_patrimony_snapshot ON public.patrimony_snapshots USING btree ("userId", "referenceMonth", basis, "assetClass")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_refresh_tokens_token_hash ON public.refresh_tokens USING btree ("tokenHash")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_tax_assessment_user_month_class_modality ON public.tax_monthly_assessments USING btree ("userId", "referenceMonth", "assetClass", modality)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_transactions_operation ON public.transactions USING btree ("operationId") WHERE (("operationId" IS NOT NULL) AND ("deletedAt" IS NULL))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_users_email ON public.users USING btree (email)`,
    );
    await queryRunner.query(`ALTER TABLE ONLY public.tax_monthly_assessments
    ADD CONSTRAINT "FK_0a21995c140afca979d3a500ff4" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.categories
    ADD CONSTRAINT "FK_13e8b2a21988bec6fdcbb1fa741" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.custodians
    ADD CONSTRAINT "FK_19aa1e37379a3ed6283defd745a" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_1b2c3d4e5f6a7b8c9d0e1f2a3b4" FOREIGN KEY ("destinationAccountId") REFERENCES public.accounts(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "FK_2120212425c06cf59434e1089af" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.budgets
    ADD CONSTRAINT "FK_27e688ddf1ff3893b43065899f9" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "FK_293f1ba9756669b7906071ef79e" FOREIGN KEY ("custodianId") REFERENCES public.custodians(id) ON DELETE RESTRICT`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_2c3d4e5f6a7b8c9d0e1f2a3b4c5" FOREIGN KEY ("operationId") REFERENCES public.operations(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.fixed_income_applications
    ADD CONSTRAINT "FK_33213de0d14a2040f5cb0172dcc" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT "FK_3aa23c0a6d107393e8b40e3e2a6" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.budgets
    ADD CONSTRAINT "FK_3ece6e1292b7a86ba82145775a7" FOREIGN KEY ("categoryId") REFERENCES public.categories(id) ON DELETE RESTRICT`);
    await queryRunner.query(`ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT "FK_610102b60fea1455310ccd299de" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_6bb58f2b6e30cb51a6504599f41" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT "FK_7a1b2c3d4e5f6a7b8c9d0e1f2a3" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_86e965e74f9cc66149cf6c90f64" FOREIGN KEY ("categoryId") REFERENCES public.categories(id) ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE ONLY public.patrimony_snapshots
    ADD CONSTRAINT "FK_8b9c0d1e2f3a4b5c6d7e8f9a0b1" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_9a4a1d1e4e8b1c1a5d6f7a8b9c0" FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.fixed_income_applications
    ADD CONSTRAINT "FK_ab728b032c85e1860e5dde007f9" FOREIGN KEY ("custodianId") REFERENCES public.custodians(id) ON DELETE RESTRICT`);
    await queryRunner.query(`ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT "FK_d3e8112cc4d6ffbc5c462f36728" FOREIGN KEY ("parentTransactionId") REFERENCES public.transactions(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.assets
    ADD CONSTRAINT "FK_d8cf9bdec7d2fad0852aec349c1" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT "FK_fa37ba26e3c20df47c220da068e" FOREIGN KEY ("assetId") REFERENCES public.assets(id) ON DELETE RESTRICT`);
    await queryRunner.query(`ALTER TABLE ONLY public.assets
    ADD CONSTRAINT fk_assets_import_batch FOREIGN KEY ("importBatchId") REFERENCES public.import_batches(id) ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE ONLY public.custodians
    ADD CONSTRAINT fk_custodians_import_batch FOREIGN KEY ("importBatchId") REFERENCES public.import_batches(id) ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE ONLY public.operations
    ADD CONSTRAINT fk_operations_import_batch FOREIGN KEY ("importBatchId") REFERENCES public.import_batches(id) ON DELETE SET NULL`);
  }
}
