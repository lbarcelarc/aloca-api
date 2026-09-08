import { DataSource, QueryRunner } from 'typeorm';
import { postgresSslOptions } from '../common/database/postgres-ssl';

/**
 * Testes de constraint que só o BANCO pode provar.
 *
 * A forma de uma linha de `transactions` é garantia estrutural, não
 * disciplina de service: o CHECK `chk_transactions_transfer_shape` é quem
 * torna impossível uma transferência com categoria, uma transferência para
 * a própria conta, uma despesa com conta de destino ou um movimento de
 * investimento com os dois lados em conta. Os specs unitários provam que o
 * service não TENTA gravar essas linhas; estes provam que o Postgres as
 * RECUSA — que é a diferença entre a garantia existir e a gente acreditar
 * que existe.
 *
 * É um CHECK só, com três grupos de regra, e cada grupo tem seus casos
 * aqui: (1) a forma da transferência entre contas, (2) a forma do
 * movimento vinculado a operação de investimento, e (3) a exclusão mútua
 * entre transferência e categoria. Junto vai o índice
 * `uq_transactions_operation`, que impede uma operação de acumular dois
 * movimentos de caixa.
 *
 * Roda apenas com TEST_DATABASE_URL definido, e deliberadamente NÃO
 * reaproveita DATABASE_URL: escrever no banco da aplicação por acidente é
 * exatamente o que não pode acontecer. Tudo roda dentro de uma transação
 * com ROLLBACK ao final — nada é persistido, nem quando o teste falha.
 *
 *   TEST_DATABASE_URL='postgres://...' npx jest transaction-constraints
 *
 * Sem a variável, a suíte reporta estes testes como skipped.
 */
const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** QueryRunner.query devolve `any`; centraliza o cast num único lugar tipado. */
async function rows<T>(
  runner: QueryRunner,
  sql: string,
  params?: unknown[],
): Promise<T[]> {
  return (await runner.query(sql, params)) as T[];
}

/** check_violation — o código que o Postgres devolve num CHECK recusado. */
const CHECK_VIOLATION = '23514';
/** unique_violation. */
const UNIQUE_VIOLATION = '23505';
/** not_null_violation. */
const NOT_NULL_VIOLATION = '23502';

const SHAPE = 'chk_transactions_transfer_shape';

describeDb('Constraints de transação no banco', () => {
  let dataSource: DataSource;
  let runner: QueryRunner;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.TEST_DATABASE_URL,
      // A URL vai explícita: sem ela, `postgresSslOptions` leria
      // DATABASE_URL (o Neon) e exigiria TLS de um Postgres local, que não
      // fala TLS. Contra um banco de teste REMOTO, a verificação de
      // certificado continua ligada, como em produção.
      ssl: postgresSslOptions(process.env, process.env.TEST_DATABASE_URL),
    });
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();

    const [user] = await rows<{ id: string }>(
      runner,
      `INSERT INTO users ("email", "passwordHash", "name")
       VALUES ('tx-constraints@test.local', 'x', 'Teste') RETURNING id`,
    );
    ids.userId = user.id;

    const accounts = await rows<{ id: string }>(
      runner,
      `INSERT INTO accounts ("userId", "name", "type", "initialBalance", "initialDate")
       VALUES ($1, 'Corrente', 'CHECKING', '1000.00', '2026-01-01'),
              ($1, 'Poupanca', 'SAVINGS', '0.00', '2026-01-01')
       RETURNING id`,
      [ids.userId],
    );
    ids.accountA = accounts[0].id;
    ids.accountB = accounts[1].id;

    const [category] = await rows<{ id: string }>(
      runner,
      `INSERT INTO categories ("userId", "name", "type")
       VALUES ($1, 'Mercado', 'EXPENSE') RETURNING id`,
      [ids.userId],
    );
    ids.categoryId = category.id;

    const [asset] = await rows<{ id: string }>(
      runner,
      `INSERT INTO assets ("userId", "ticker", "name", "class", "currency")
       VALUES ($1, 'PETR4', 'Petrobras', 'ACAO', 'BRL') RETURNING id`,
      [ids.userId],
    );
    const [custodian] = await rows<{ id: string }>(
      runner,
      `INSERT INTO custodians ("userId", "name") VALUES ($1, 'XP') RETURNING id`,
      [ids.userId],
    );
    const [operation] = await rows<{ id: string }>(
      runner,
      `INSERT INTO operations ("userId", "assetId", "custodianId", "type", "operationDate", "quantity", "unitPrice", "fees")
       VALUES ($1, $2, $3, 'BUY', '2026-01-05', '100', '34.90', '9.90') RETURNING id`,
      [ids.userId, asset.id, custodian.id],
    );
    ids.operationId = operation.id;
  });

  afterEach(async () => {
    await runner.rollbackTransaction();
    await runner.release();
  });

  /** Insere uma linha crua em `transactions`, com os defaults do caso feliz. */
  const insertTransaction = (overrides: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {
      userId: ids.userId,
      type: 'EXPENSE',
      status: 'PENDING',
      amount: '150.00',
      description: 'Linha de teste',
      categoryId: ids.categoryId,
      categoryNameSnapshot: 'Mercado',
      accountId: ids.accountA,
      destinationAccountId: null,
      operationId: null,
      competenceDate: '2026-01-01',
      dueDate: '2026-01-10',
      ...overrides,
    };

    const columns = Object.keys(row);
    const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
    return runner.query(
      `INSERT INTO transactions (${columns.map((c) => `"${c}"`).join(', ')})
       VALUES (${placeholders})`,
      Object.values(row),
    );
  };

  const transfer = (overrides: Record<string, unknown> = {}) =>
    insertTransaction({
      type: 'TRANSFER',
      categoryId: null,
      categoryNameSnapshot: null,
      destinationAccountId: ids.accountB,
      ...overrides,
    });

  describe('forma da transferência entre contas', () => {
    it('aceita a transferência bem formada', async () => {
      await expect(transfer()).resolves.toBeDefined();
    });

    it('recusa transferência sem conta de destino', async () => {
      // Sem destino e sem operação, o dinheiro sairia de uma conta e não
      // chegaria a lugar nenhum.
      await expect(
        transfer({ destinationAccountId: null }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa transferência para a própria conta', async () => {
      await expect(
        transfer({ destinationAccountId: ids.accountA }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa transferência sem conta de origem quando não há operação', async () => {
      await expect(transfer({ accountId: null })).rejects.toMatchObject({
        code: CHECK_VIOLATION,
        constraint: SHAPE,
      });
    });

    it('recusa despesa com conta de destino', async () => {
      // O destino é campo de transferência; numa despesa ele não
      // significaria nada, e o UNION ALL do saldo creditaria a conta.
      await expect(
        insertTransaction({ destinationAccountId: ids.accountB }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });
  });

  describe('exclusão mútua entre transferência e categoria', () => {
    it('recusa transferência com categoria', async () => {
      // Categoria classifica GASTO, e transferência não é gasto. É a
      // categoria nula que a mantém fora do relatório por categoria: o
      // `spent` do orçamento agrupa por categoryId.
      await expect(
        transfer({ categoryId: ids.categoryId }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa transferência com snapshot de categoria', async () => {
      await expect(
        transfer({ categoryNameSnapshot: 'Mercado' }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa receita/despesa sem snapshot de categoria', async () => {
      // A coluna é nullable desde as transferências; quem exige o
      // snapshot em receita e despesa passou a ser o CHECK.
      await expect(
        insertTransaction({ categoryNameSnapshot: null }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa receita/despesa sem conta', async () => {
      // `accountId` deixou de ser NOT NULL na coluna (venda de ativo tem
      // a conta no destino), e o invariante mudou de lugar em vez de
      // sumir: este teste é a prova de que ele continua valendo.
      await expect(
        insertTransaction({ accountId: null }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });
  });

  describe('forma do movimento vinculado a operação de investimento', () => {
    it('aceita a compra: conta na origem, destino vazio', async () => {
      await expect(
        transfer({
          operationId: ids.operationId,
          accountId: ids.accountA,
          destinationAccountId: null,
        }),
      ).resolves.toBeDefined();
    });

    it('aceita a venda: origem vazia, conta no destino', async () => {
      await expect(
        transfer({
          operationId: ids.operationId,
          accountId: null,
          destinationAccountId: ids.accountB,
        }),
      ).resolves.toBeDefined();
    });

    it('recusa os DOIS lados em conta quando há operação', async () => {
      // O outro lado é o investimento, que não é conta nenhuma. Duas
      // contas mais uma operação seria uma terceira coisa, sem
      // significado definido.
      await expect(
        transfer({
          operationId: ids.operationId,
          accountId: ids.accountA,
          destinationAccountId: ids.accountB,
        }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa NENHUM lado em conta', async () => {
      await expect(
        transfer({
          operationId: ids.operationId,
          accountId: null,
          destinationAccountId: null,
        }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa despesa vinculada a operação', async () => {
      // Aportar não é gastar: se o movimento pudesse ser EXPENSE, o
      // relatório de gasto por categoria ficaria inutilizável em
      // qualquer mês com aporte.
      await expect(
        insertTransaction({ operationId: ids.operationId }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa DOIS movimentos de caixa para a mesma operação', async () => {
      await transfer({
        operationId: ids.operationId,
        destinationAccountId: null,
      });

      await expect(
        transfer({ operationId: ids.operationId, destinationAccountId: null }),
      ).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
        constraint: 'uq_transactions_operation',
      });
    });

    it('o índice de operação ignora as linhas excluídas', async () => {
      // Parcial em `deletedAt IS NULL`: excluir a operação e recriá-la
      // não pode esbarrar no movimento antigo, que é soft delete.
      await transfer({
        operationId: ids.operationId,
        destinationAccountId: null,
      });
      await runner.query(
        `UPDATE transactions SET "deletedAt" = now() WHERE "operationId" = $1`,
        [ids.operationId],
      );

      await expect(
        transfer({ operationId: ids.operationId, destinationAccountId: null }),
      ).resolves.toBeDefined();
    });
  });

  describe('forma do PROVENTO vinculado (Bloco 4b)', () => {
    // Este grupo é o que a migration Phase15 tornou possível. ANTES dela,
    // medido contra Postgres 16, uma INCOME com `operationId` era
    // RECUSADA com e sem categoria: o ramo ELSE exigia `operationId` nulo,
    // e provento vinculado à operação era impossível, não improvável.
    const provento = (overrides: Record<string, unknown> = {}) =>
      insertTransaction({
        type: 'INCOME',
        status: 'PAID',
        amount: '180.00',
        description: 'Dividendo de PETR4',
        categoryId: null,
        categoryNameSnapshot: null,
        accountId: ids.accountA,
        destinationAccountId: null,
        operationId: ids.operationId,
        ...overrides,
      });

    it('aceita INCOME vinculada à operação, sem categoria', async () => {
      await expect(provento()).resolves.toBeDefined();
    });

    it('recusa provento com categoria: a classificação é o ativo', async () => {
      // Semear uma categoria "Dividendos" convida a relançar como receita
      // o que o patrimônio já contabiliza — o mesmo dinheiro apareceria
      // duas vezes. O CHECK impede que a linha nasça assim.
      await expect(
        provento({
          categoryId: ids.categoryId,
          categoryNameSnapshot: 'Mercado',
        }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa provento com snapshot de categoria e sem categoria', async () => {
      await expect(
        provento({ categoryNameSnapshot: 'Mercado' }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('recusa DESPESA vinculada a operação: não existe evento assim', async () => {
      // Não há evento de ledger que tire dinheiro do caixa e não seja
      // compra — e compra é TRANSFER. Afrouxar o CHECK para "qualquer
      // não-transferência com operação" abriria essa forma sem que nada
      // no código a produzisse.
      await expect(provento({ type: 'EXPENSE' })).rejects.toMatchObject({
        code: CHECK_VIOLATION,
        constraint: SHAPE,
      });
    });

    it('recusa provento sem conta: receita exige onde o dinheiro entrou', async () => {
      await expect(provento({ accountId: null })).rejects.toMatchObject({
        code: CHECK_VIOLATION,
        constraint: SHAPE,
      });
    });

    it('recusa provento com conta de DESTINO, a forma da venda', async () => {
      // O erro que a analogia induz: "dinheiro entrando, logo destino".
      // Em receita o destino tem que ser nulo — a conta vai na origem.
      await expect(
        provento({ accountId: null, destinationAccountId: ids.accountA }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION, constraint: SHAPE });
    });

    it('a forma ANTIGA de receita continua válida, e é o que a migration promete', async () => {
      // Toda linha existente satisfaz o CHECK novo porque a forma 1 do
      // ramo ELSE é literalmente o predicado de antes.
      await expect(
        insertTransaction({ type: 'INCOME', status: 'PAID' }),
      ).resolves.toBeDefined();
    });

    it('o índice único vale para provento também: uma operação, um movimento', async () => {
      await provento();
      await expect(provento()).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });
  });

  describe('invariantes que continuam sendo da coluna, não do CHECK', () => {
    it('recusa transação sem usuário', async () => {
      await expect(insertTransaction({ userId: null })).rejects.toMatchObject({
        code: NOT_NULL_VIOLATION,
      });
    });
  });
});
