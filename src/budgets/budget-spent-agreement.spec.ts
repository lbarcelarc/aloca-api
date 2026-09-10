import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import '../common/testing/isolation-env.fake';
import { AppModule } from '../app.module';
import { DecimalSerializerInterceptor } from '../common/serialization/decimal-serializer.interceptor';
import { UniqueViolationFilter } from '../common/database/unique-violation.filter';

/**
 * O `spent` DO ORÇAMENTO E O `byCategory` DO RESUMO CONCORDAM — contra
 * Postgres real, pelas duas ROTAS.
 *
 * ---
 * POR QUE ISTO NÃO PODE SER UNITÁRIO
 *
 * As duas somas são SQL: `BudgetsService.findForMonth` e
 * `TransactionsService.buildByCategory`, cada uma com o seu `GROUP BY`,
 * em módulos diferentes. O spec unitário de cada lado mocka o
 * QueryBuilder, então prova que o service PEDE o filtro — e um mock que
 * devolve linhas prontas passaria igual com a query somando receita.
 *
 * Só o banco prova que a linha de receita não volta, e só as duas rotas
 * de pé provam que os dois números batem. É a mesma distinção que a suíte
 * de isolamento faz, e pela mesma razão.
 *
 * ---
 * O DEFEITO QUE ELE FECHA
 *
 * `spent` somava TUDO que não fosse CANCELED; o `byCategory` já
 * selecionava `EXPENSE`. Dois números respondendo à mesma pergunta sobre
 * a mesma categoria, no mesmo mês, na mesma tela — e só um declarava a
 * lacuna, o que é pior que os dois estarem errados juntos: quem confiasse
 * no que declara concluiria que o outro estava certo.
 *
 * Roda só com TEST_DATABASE_URL, como os de constraint e os de
 * isolamento, e pela mesma razão: escrever no banco da aplicação por
 * acidente é o que não pode acontecer. Este arquivo CRIA dados.
 *
 *   TEST_DATABASE_URL='postgres://...' npm run test:budget-spent
 */
const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

interface CategoriaSlice {
  categoryId: number | null;
  totals: { total: string };
}

describeDb('spent do orçamento x byCategory do resumo', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let token: string;
  let contaId: number;
  let cartaoId: number;
  let despesaId: number;
  let receitaId: number;

  const MES = '2026-09-01';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    // ⚠️ OS MESMOS GLOBAIS DO `main.ts`, e o interceptor NÃO é detalhe: é
    // ele que dá escala fixa a todo valor monetário da resposta. Sem ele
    // este spec compararia "1620" com "1620" em vez de "1620.00" com
    // "1620.00" — passaria, e estaria comparando dois números de um app
    // que não é o que roda. Medido em 10/09/2026.
    app.useGlobalInterceptors(
      new DecimalSerializerInterceptor(app.get(DataSource)),
    );
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new UniqueViolationFilter(app.get(HttpAdapterHost).httpAdapter),
    );
    await app.init();

    dataSource = app.get(DataSource);
    // A mesma guarda do spec de isolamento: a ordem dos imports aponta a
    // DATABASE_URL para o banco de teste, e aqui se confere em RUNTIME —
    // este arquivo escreve linhas, e escrever no Neon por acidente é o
    // que não pode acontecer.
    const url = (dataSource.options as { url?: string }).url;
    if (url !== process.env.TEST_DATABASE_URL) {
      throw new Error(
        'A DataSource que subiu não é a de teste. Abortando antes de gravar.',
      );
    }

    const http = () => request(server());
    /**
     * ⚠️ ALEATÓRIO, NÃO `Date.now()` — o relógio da suíte é CONGELADO, então
     * `Date.now()` devolve o mesmo número em toda execução e o e-mail deixa
     * de ser único: a segunda rodada contra o mesmo banco batia em 409 no
     * `register`, e as quatro asserções caíam por uma causa que não é a
     * delas. Medido em 10/09/2026.
     */
    const email = `spent-agreement-${Math.random().toString(36).slice(2)}@test.local`;
    const registro = await http()
      .post('/auth/register')
      .send({ email, password: 'Senha!123', name: 'Concordancia' })
      .expect(201);
    token = (registro.body as { accessToken: string }).accessToken;

    const auth = { Authorization: `Bearer ${token}` };
    const post = (path: string, body: Record<string, unknown>) =>
      http().post(path).set(auth).send(body);

    const conta = await post('/accounts', {
      name: 'Corrente',
      type: 'CHECKING',
      initialBalance: '9000.00',
      initialDate: '2026-09-01',
    }).expect(201);
    contaId = (conta.body as { id: number }).id;

    const cartao = await post('/accounts', {
      name: 'Cartao',
      type: 'CREDIT_CARD',
      initialBalance: '0.00',
      initialDate: '2026-09-01',
      closingDay: 25,
      dueDay: 5,
    }).expect(201);
    cartaoId = (cartao.body as { id: number }).id;

    const categorias = await http().get('/categories').set(auth).expect(200);
    const lista = categorias.body as {
      id: number;
      name: string;
      type: string;
    }[];
    despesaId = lista.find((c) => c.type === 'EXPENSE')!.id;
    receitaId = lista.find((c) => c.type === 'INCOME')!.id;

    // O mês montado com TUDO que já divergiu ou poderia divergir: despesa
    // pendente, despesa cancelada, RECEITA na mesma competência,
    // transferência entre contas, estorno de cartão (INCOME, que por
    // regra do sistema carrega categoria de RECEITA) e uma ocorrência de
    // regra recorrente.
    await post('/transactions', {
      type: 'EXPENSE',
      description: 'Aluguel',
      categoryId: despesaId,
      accountId: contaId,
      amount: '1500.00',
      competenceDate: MES,
      dueDate: '2026-09-10',
    }).expect(201);

    const cancelada = await post('/transactions', {
      type: 'EXPENSE',
      description: 'Cancelada',
      categoryId: despesaId,
      accountId: contaId,
      amount: '300.00',
      competenceDate: MES,
      dueDate: '2026-09-10',
    }).expect(201);
    await http()
      .patch(
        `/transactions/${(cancelada.body as { id: number }[])[0].id}/cancel`,
      )
      .set(auth)
      .send({})
      .expect(200);

    await post('/transactions', {
      type: 'INCOME',
      description: 'Salario',
      categoryId: receitaId,
      accountId: contaId,
      amount: '7000.00',
      competenceDate: MES,
      dueDate: '2026-09-05',
    }).expect(201);

    const outra = await post('/accounts', {
      name: 'Poupanca',
      type: 'SAVINGS',
      initialBalance: '0.00',
      initialDate: '2026-09-01',
    }).expect(201);
    await post('/transactions/transfer', {
      fromAccountId: contaId,
      toAccountId: (outra.body as { id: number }).id,
      amount: '700.00',
      description: 'Para a poupanca',
      competenceDate: MES,
      dueDate: '2026-09-20',
    }).expect(201);

    await post('/transactions/card-purchase', {
      type: 'INCOME',
      description: 'Estorno',
      categoryId: receitaId,
      accountId: cartaoId,
      amount: '200.00',
      purchaseDate: '2026-09-10',
    }).expect(201);

    await post('/recurrences', {
      type: 'EXPENSE',
      description: 'Internet',
      categoryId: despesaId,
      accountId: contaId,
      amount: '120.00',
      intervalMonths: 1,
      startDate: MES,
      firstDueDate: '2026-09-15',
    }).expect(201);

    await post('/budgets', {
      categoryId: despesaId,
      referenceMonth: MES,
      limitAmount: '3000.00',
    }).expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  /** `getHttpServer()` devolve `any`; o cast vive num lugar só, como no
   * spec de isolamento. */
  const server = () => app.getHttpServer() as Parameters<typeof request>[0];

  const spentDoOrcamento = async (mes: string): Promise<string> => {
    const resposta = await request(server())
      .get(`/budgets?month=${mes}`)
      .set(auth())
      .expect(200);
    const linhas = resposta.body as { categoryId: number; spent: string }[];
    return linhas.find((b) => b.categoryId === despesaId)!.spent;
  };

  const fatiaDoResumo = async (mes: string): Promise<string> => {
    const resposta = await request(server())
      .get(`/transactions/summary?month=${mes}`)
      .set(auth())
      .expect(200);
    const body = resposta.body as {
      byCategory: { categories: CategoriaSlice[] };
    };
    const fatia = body.byCategory.categories.find(
      (c) => c.categoryId === despesaId,
    );
    return fatia ? fatia.totals.total : '0.00';
  };

  it('os dois números batem no mês que tem de tudo', async () => {
    const spent = await spentDoOrcamento(MES);
    const fatia = await fatiaDoResumo(MES);

    expect(spent).toBe(fatia);
    // 1.500 do aluguel + 120 da ocorrência recorrente. A cancelada (300),
    // o salário (7.000), a transferência (700) e o estorno (200) ficam de
    // fora dos DOIS.
    expect(spent).toBe('1620.00');
  });

  it('e batem também num mês FUTURO, que só tem linha de regra', async () => {
    const futuro = '2027-03-01';
    await request(server())
      .post('/budgets')
      .set(auth())
      .send({
        categoryId: despesaId,
        referenceMonth: futuro,
        limitAmount: '500.00',
      })
      .expect(201);

    const spent = await spentDoOrcamento(futuro);
    expect(spent).toBe(await fatiaDoResumo(futuro));
    expect(spent).toBe('120.00');
  });

  /**
   * A divergência inteira morava aqui: `spent` somava o salário e
   * chamava aquilo de gasto, enquanto o `byCategory` não trazia fatia
   * nenhuma para a mesma categoria. Agora a criação é recusada.
   */
  it('orçamento em categoria de receita é recusado com a razão', async () => {
    const resposta = await request(server())
      .post('/budgets')
      .set(auth())
      .send({
        categoryId: receitaId,
        referenceMonth: MES,
        limitAmount: '1000.00',
      })
      .expect(400);

    expect((resposta.body as { message: string }).message).toContain(
      'categoria de receita',
    );
  });

  /**
   * E o herdado — o que já estivesse gravado antes da recusa — soma ZERO
   * e DIZ por quê. Semeado direto no banco porque a rota não o cria mais.
   */
  it('orçamento herdado em categoria de receita soma zero e se declara', async () => {
    await dataSource.query(
      `INSERT INTO budgets ("userId", "categoryId", "referenceMonth", "limitAmount")
       SELECT "userId", $1, $2, '1000.00' FROM budgets WHERE "categoryId" = $3 LIMIT 1
       ON CONFLICT DO NOTHING`,
      [receitaId, MES, despesaId],
    );

    const resposta = await request(server())
      .get(`/budgets?month=${MES}`)
      .set(auth())
      .expect(200);
    const linhas = resposta.body as {
      categoryId: number;
      spent: string;
      unsupportedCategory?: string;
    }[];
    const herdado = linhas.find((b) => b.categoryId === receitaId)!;

    expect(herdado.spent).toBe('0.00');
    expect(herdado.unsupportedCategory).toContain('receita');
  });

  /**
   * ⚠️ A MESMA FRASE NOS DOIS LADOS, e não "uma frase parecida".
   *
   * Os dois números são a mesma conta desde 10/09/2026; textos diferentes
   * fariam a tela parecer ter duas. A ressalva do mês FUTURO ficou de fora
   * dos dois de propósito: ela é sobre o recorte, não sobre a soma, e quem
   * sabe qual mês está na tela é a tela. Ver o docblock de `NAO_RESPONDE`.
   */
  it('a ressalva do orçamento é a MESMA do resumo', async () => {
    const orcamentos = await request(server())
      .get(`/budgets?month=${MES}`)
      .set(auth())
      .expect(200);
    const resumo = await request(server())
      .get(`/transactions/summary?month=${MES}`)
      .set(auth())
      .expect(200);

    const doOrcamento = (orcamentos.body as { doesNotAnswer: string }[])[0]
      .doesNotAnswer;
    const doResumo = (resumo.body as { byCategory: { doesNotAnswer: string } })
      .byCategory.doesNotAnswer;

    expect(doOrcamento).toBe(doResumo);
    // E nenhuma das duas fala do mês futuro: isso é assunto da tela.
    expect(doOrcamento).not.toContain('futuro');
  });
});
