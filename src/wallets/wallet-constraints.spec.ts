import { DataSource, QueryRunner } from 'typeorm';

/**
 * Testes de constraint que só o banco pode provar: o invariante "um par
 * (ativo, custodiante) pertence a exatamente uma carteira" precisa ser
 * recusado pelo Postgres, não apenas pelo service — é essa garantia
 * estrutural que sustenta tax e position-calculator ignorando walletId.
 *
 * Roda apenas com TEST_DATABASE_URL definido (deliberadamente NÃO reaproveita
 * DATABASE_URL, para não escrever no banco da aplicação por acidente). Tudo
 * acontece dentro de uma transação com ROLLBACK ao final: nada é persistido.
 *
 *   TEST_DATABASE_URL='postgres://...' npx jest wallet-constraints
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

describeDb('Constraints de carteira no banco', () => {
  let dataSource: DataSource;
  let runner: QueryRunner;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.TEST_DATABASE_URL,
      ssl: { rejectUnauthorized: false },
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
       VALUES ('wallet-constraints@test.local', 'x', 'Teste') RETURNING id`,
    );
    ids.userId = user.id;

    const wallets = await rows<{ id: string }>(
      runner,
      `INSERT INTO wallets ("userId", "name", "isDefault")
       VALUES ($1, 'Principal', true), ($1, 'Reserva', false) RETURNING id`,
      [ids.userId],
    );
    ids.walletA = wallets[0].id;
    ids.walletB = wallets[1].id;

    const [asset] = await rows<{ id: string }>(
      runner,
      `INSERT INTO assets ("userId", "ticker", "name", "class", "currency")
       VALUES ($1, 'PETR4', 'Petrobras', 'ACAO', 'BRL') RETURNING id`,
      [ids.userId],
    );
    ids.assetId = asset.id;

    const [custodian] = await rows<{ id: string }>(
      runner,
      `INSERT INTO custodians ("userId", "name") VALUES ($1, 'XP') RETURNING id`,
      [ids.userId],
    );
    ids.custodianId = custodian.id;
  });

  afterEach(async () => {
    await runner.rollbackTransaction();
    await runner.release();
  });

  const insertAssignment = (walletId: string, custodianId = ids.custodianId) =>
    runner.query(
      `INSERT INTO position_wallet_assignments ("userId", "assetId", "custodianId", "walletId")
       VALUES ($1, $2, $3, $4)`,
      [ids.userId, ids.assetId, custodianId, walletId],
    );

  it('o banco recusa atribuir o mesmo par a duas carteiras', async () => {
    await insertAssignment(ids.walletA);

    await expect(insertAssignment(ids.walletB)).rejects.toMatchObject({
      code: '23505', // unique_violation
      constraint: 'uq_pos_wallet_assignment_pair',
    });
  });

  it('o banco recusa duplicar o par mesmo apontando para a mesma carteira', async () => {
    await insertAssignment(ids.walletA);

    await expect(insertAssignment(ids.walletA)).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('o mesmo ativo em outro custodiante pode ir para outra carteira', async () => {
    await insertAssignment(ids.walletA);

    const [outro] = await rows<{ id: string }>(
      runner,
      `INSERT INTO custodians ("userId", "name") VALUES ($1, 'Rico') RETURNING id`,
      [ids.userId],
    );

    await expect(
      insertAssignment(ids.walletB, outro.id),
    ).resolves.toBeDefined();
  });

  it('o banco recusa apagar de vez uma carteira com posição atribuída', async () => {
    await insertAssignment(ids.walletA);

    // ON DELETE RESTRICT devolve restrict_violation (23001), não
    // foreign_key_violation (23503) — este último é o de NO ACTION.
    await expect(
      runner.query(`DELETE FROM wallets WHERE id = $1`, [ids.walletA]),
    ).rejects.toMatchObject({ code: '23001' });
  });

  it('o banco recusa duas carteiras Principal para o mesmo usuário', async () => {
    await expect(
      runner.query(
        `INSERT INTO wallets ("userId", "name", "isDefault") VALUES ($1, 'Outra principal', true)`,
        [ids.userId],
      ),
    ).rejects.toMatchObject({
      code: '23505',
      constraint: 'uq_wallets_user_default',
    });
  });
});
