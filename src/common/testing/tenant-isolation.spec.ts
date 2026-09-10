import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
// PRIMEIRO import de propósito: aponta DATABASE_URL para o banco de teste
// antes que `app.module` (e o ConfigModule dentro dele) leia o .env.
import './isolation-env.fake';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../../app.module';

/**
 * ISOLAMENTO POR USUÁRIO, contra Postgres real.
 *
 * Pede TODA rota de recurso (`:id`) com o token de OUTRO usuário e exige
 * 404 em todas — e depois exige que o dono consiga usar as mesmas rotas,
 * porque um service que recusa tudo passaria na primeira metade.
 *
 * ---
 * POR QUE ISSO NÃO PODE SER UNITÁRIO
 *
 * O teste unitário prova que o service PEDE o filtro. Só o banco prova que
 * a linha não volta — e só o app inteiro de pé prova que guard, pipe,
 * controller e service estão encadeados. Um `ParseIntPipe` que aceitasse
 * qualquer coisa, ou um guard desligado por engano numa rota, não
 * apareceria em nenhum mock.
 *
 * ---
 * POR QUE ELE EXISTE AGORA
 *
 * Enquanto os ids eram uuid, pedir recurso alheio exigia adivinhar
 * `9f3b1c2e-…`. Com id inteiro sequencial, `/accounts/43` é uma tentativa,
 * e o isolamento deixa de ser dívida teórica para virar a única defesa.
 * Este arquivo nasceu ANTES da troca de propósito: teste que passa no uuid
 * e continua passando no int é evidência de que a troca não afrouxou nada.
 *
 * ---
 * COMO RODAR
 *
 *   docker run -d --name aloca-test-pg -e POSTGRES_PASSWORD=test \
 *     -e POSTGRES_DB=aloca_test -p 55432:5432 postgres:16-alpine
 *   export TESTURL='postgres://postgres:test@localhost:55432/aloca_test'
 *   DATABASE_URL="$TESTURL" npm run migration:run
 *   TEST_DATABASE_URL="$TESTURL" npm run test:isolation
 *
 * Sem `TEST_DATABASE_URL` a suíte reporta estes testes como skipped. A
 * variável é separada de `DATABASE_URL` pela mesma razão do spec de
 * constraints: escrever no banco da aplicação por acidente é exatamente o
 * que não pode acontecer. Aqui o cuidado é maior, porque este arquivo
 * CRIA usuários e dados — e por isso ele também confere, em tempo de
 * execução, que a URL em uso é a de teste.
 */
const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** Uma rota de recurso e o corpo mínimo que passa pelo ValidationPipe. */
interface RouteCase {
  method: 'get' | 'post' | 'patch' | 'delete';
  /**
   * Caminho com `{chave}` no lugar de cada id, onde `chave` é o recurso
   * semeado em `owned`. Rota com dois ids (o par do portfólio) entra na
   * mesma tabela sem caso especial.
   */
  path: string;
  /**
   * Corpo válido. NÃO é detalhe: o ValidationPipe roda ANTES do
   * controller, então um corpo inválido devolveria 400 e o teste passaria
   * a afirmar "não é 404" por motivo errado.
   */
  body?: Record<string, unknown>;
  /** Rotas destrutivas rodam por último na verificação do dono. */
  destructive?: boolean;
}

describeDb('Isolamento por usuário — todas as rotas :id', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  /** Token do dono dos recursos e o do intruso. */
  let ownerToken: string;
  let intruderToken: string;

  let ownerEmail: string;

  /** Ids criados pelo DONO. É o que o intruso tenta alcançar. */
  const owned: Record<string, number> = {};

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const testUrl = process.env.TEST_DATABASE_URL!;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    // Mesmos globais do main.ts: sem eles, o teste exercitaria um app que
    // não é o que roda em produção.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    dataSource = app.get(DataSource);
    const url = (dataSource.options as { url?: string }).url;
    if (url !== testUrl) {
      throw new Error(
        'A aplicação subiu contra outro banco que não o de teste. ' +
          'Abortando antes de escrever qualquer linha.',
      );
    }

    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const stamp = Date.now();

    const register = async (email: string) => {
      const response = await request(server)
        .post('/auth/register')
        .send({ email, password: 'S3nhaForte!23', name: 'Teste' })
        .expect(201);
      return (response.body as { accessToken: string }).accessToken;
    };

    ownerEmail = `dono-${stamp}@isolation.test`;
    ownerToken = await register(ownerEmail);
    intruderToken = await register(`intruso-${stamp}@isolation.test`);

    await seedOwnedResources(server, ownerToken);
  }, 60_000);

  afterAll(async () => {
    // Limpa só o que este arquivo criou: os dois usuários, e o cascade de
    // `users` leva o resto junto.
    if (dataSource?.isInitialized) {
      await dataSource.query(
        `DELETE FROM users WHERE email LIKE '%@isolation.test'`,
      );
    }
    await app?.close();
  });

  /** Cria um de cada recurso como DONO, guardando os ids em `owned`. */
  async function seedOwnedResources(
    server: Parameters<typeof request>[0],
    token: string,
  ) {
    const post = (path: string, body: Record<string, unknown>) =>
      request(server).post(path).set(auth(token)).send(body);

    const account = await post('/accounts', {
      name: 'Conta do dono',
      type: 'CHECKING',
      initialBalance: '1000.00',
      initialDate: '2026-08-01',
    }).expect(201);
    owned.account = (account.body as { id: number }).id;

    const card = await post('/accounts', {
      name: 'Cartão do dono',
      type: 'CREDIT_CARD',
      initialBalance: '0.00',
      initialDate: '2026-08-01',
      closingDay: 25,
      dueDay: 5,
    }).expect(201);
    owned.card = (card.body as { id: number }).id;

    const category = await post('/categories', {
      name: `Categoria do dono ${Date.now()}`,
      type: 'EXPENSE',
    }).expect(201);
    owned.category = (category.body as { id: number }).id;

    const transaction = await post('/transactions', {
      type: 'EXPENSE',
      description: 'Do dono',
      categoryId: owned.category,
      accountId: owned.account,
      amount: '10.00',
      competenceDate: '2026-08-01',
      dueDate: '2026-08-10',
    }).expect(201);
    owned.transaction = (transaction.body as { id: number }[])[0].id;

    const recurrence = await post('/recurrences', {
      type: 'EXPENSE',
      description: 'Aluguel do dono',
      categoryId: owned.category,
      accountId: owned.account,
      amount: '1500.00',
      intervalMonths: 1,
      // O relógio da suíte é 15/09/2026, e a regra não pode começar num
      // mês que já passou.
      startDate: '2026-09-01',
      firstDueDate: '2026-09-10',
    }).expect(201);
    owned.recurrence = (recurrence.body as { id: number }).id;

    const budget = await post('/budgets', {
      categoryId: owned.category,
      referenceMonth: '2026-08-01',
      limitAmount: '500.00',
    }).expect(201);
    owned.budget = (budget.body as { id: number }).id;

    const custodian = await post('/custodians', {
      name: `Corretora do dono ${Date.now()}`,
    }).expect(201);
    owned.custodian = (custodian.body as { id: number }).id;

    const asset = await post('/assets', {
      ticker: `TST${Date.now() % 100000}`,
      name: 'Ativo do dono',
      class: 'ACAO',
      currency: 'BRL',
    }).expect(201);
    owned.asset = (asset.body as { id: number }).id;

    const operation = await post('/operations', {
      type: 'BUY',
      assetId: owned.asset,
      custodianId: owned.custodian,
      operationDate: '2026-08-01',
      quantity: '100',
      unitPrice: '10.00',
    }).expect(201);
    owned.operation = (operation.body as { id: number }).id;

    // O lote de importação é semeado DIRETO no banco, e não pela rota.
    // Criar um lote de verdade exigiria um CSV da B3 válido em duas
    // requisições (preview + confirm), o que testaria o parser, não o
    // isolamento. A rota exercitada continua sendo a real —
    // `DELETE /imports/:id`.
    const batch: { id: number }[] = await dataSource.query(
      `INSERT INTO import_batches ("userId", source, "fileName", "fileHash", "rowCount", "operationCount")
       SELECT id, 'B3_NEGOTIATION', 'dono.csv', repeat('a', 64), 0, 0 FROM users WHERE email = $1
       RETURNING id`,
      [ownerEmail],
    );
    owned.importBatch = batch[0].id;

    // Snapshot semeado DIRETO no banco, como o lote de importação: gerar
    // um ponto pela rota exigiria movimentação num mês já fechado, e o que
    // se testa aqui é a remoção, não a captura. As quatro classes, porque
    // é assim que a linha nasce.
    await dataSource.query(
      `INSERT INTO patrimony_snapshots ("userId", "referenceMonth", basis, "assetClass", value, "capturedAt")
       SELECT id, DATE '2026-06-01', 'COST'::patrimony_snapshots_basis_enum,
              c::patrimony_snapshots_assetclass_enum, '100.00', now()
       FROM users, unnest(ARRAY['ACAO','BDR','CRIPTO','RENDA_FIXA']) AS c
       WHERE email = $1`,
      [ownerEmail],
    );

    const application = await post('/fixed-income/applications', {
      custodianId: owned.custodian,
      paperType: 'CDB',
      indexType: 'PREFIXADO',
      contractedRate: '13.65',
      principal: '10000.00',
      applicationDate: '2026-01-02',
    }).expect(201);
    owned.application = (application.body as { id: number }).id;
  }

  /**
   * A TABELA. Uma linha por rota de recurso.
   *
   * O corpo de cada uma é o mínimo VÁLIDO: com corpo inválido a resposta
   * seria 400 do ValidationPipe e o teste afirmaria "não vazou" sem nunca
   * ter chegado ao service.
   */
  const ROUTES: RouteCase[] = [
    { method: 'get', path: '/accounts/{account}' },
    { method: 'get', path: '/accounts/{card}/invoices' },
    {
      method: 'get',
      path: '/accounts/{card}/invoices/2026-10',
    },
    {
      method: 'patch',
      path: '/accounts/{account}',
      body: { name: 'sequestrada' },
    },
    { method: 'post', path: '/accounts/{account}/archive' },
    { method: 'post', path: '/accounts/{account}/unarchive' },
    {
      method: 'delete',
      path: '/accounts/{account}',
      destructive: true,
    },

    { method: 'get', path: '/categories/{category}' },
    {
      method: 'patch',
      path: '/categories/{category}',
      body: { name: 'sequestrada' },
    },
    { method: 'post', path: '/categories/{category}/archive' },
    {
      method: 'post',
      path: '/categories/{category}/unarchive',
    },
    {
      method: 'delete',
      path: '/categories/{category}',
      destructive: true,
    },

    { method: 'get', path: '/recurrences/{recurrence}' },
    {
      method: 'patch',
      path: '/recurrences/{recurrence}',
      body: { amount: '1600.00' },
    },
    { method: 'post', path: '/recurrences/{recurrence}/resume' },
    {
      method: 'delete',
      path: '/recurrences/{recurrence}',
      destructive: true,
    },

    { method: 'get', path: '/transactions/{transaction}' },
    {
      method: 'patch',
      path: '/transactions/{transaction}',
      body: { description: 'sequestrada' },
    },
    {
      method: 'patch',
      path: '/transactions/{transaction}/series',
      body: { description: 'sequestrada' },
    },
    {
      method: 'patch',
      path: '/transactions/{transaction}/pay',
      body: { paidAt: '2026-08-10' },
    },
    {
      method: 'patch',
      path: '/transactions/{transaction}/unpay',
    },
    {
      method: 'patch',
      path: '/transactions/{transaction}/cancel',
    },
    {
      method: 'delete',
      path: '/transactions/{transaction}',
      destructive: true,
    },

    {
      method: 'delete',
      path: '/budgets/{budget}',
      destructive: true,
    },

    { method: 'get', path: '/custodians/{custodian}' },
    {
      method: 'patch',
      path: '/custodians/{custodian}',
      body: { name: 'sequestrada' },
    },
    {
      method: 'delete',
      path: '/custodians/{custodian}',
      destructive: true,
    },

    { method: 'get', path: '/assets/{asset}' },
    {
      method: 'patch',
      path: '/assets/{asset}',
      body: { name: 'sequestrado' },
    },
    {
      method: 'delete',
      path: '/assets/{asset}',
      destructive: true,
    },

    { method: 'get', path: '/operations/{operation}' },
    {
      method: 'patch',
      path: '/operations/{operation}',
      body: { notes: 'sequestrada' },
    },
    {
      method: 'delete',
      path: '/operations/{operation}',
      destructive: true,
    },

    {
      method: 'get',
      path: '/fixed-income/applications/{application}',
    },
    {
      method: 'post',
      path: '/fixed-income/applications/{application}/simulate-redemption',
      body: { redemptionDate: '2026-06-01' },
    },
    {
      method: 'post',
      path: '/fixed-income/applications/{application}/redeem',
      body: { redemptionDate: '2026-06-01' },
      destructive: true,
    },
    {
      method: 'delete',
      path: '/fixed-income/applications/{application}',
      destructive: true,
    },

    {
      method: 'get',
      path: '/portfolio/positions/{asset}/{custodian}',
    },
    {
      method: 'delete',
      path: '/imports/{importBatch}',
      destructive: true,
    },
    // O intruso pedindo o mesmo mês recebe 404 porque não tem ponto
    // nenhum — e o dono removendo em seguida é o que prova que a linha
    // dele SOBREVIVEU à tentativa do intruso.
    {
      method: 'delete',
      path: '/patrimony/snapshots/2026-06',
      destructive: true,
    },
  ];

  const call = (route: RouteCase, token: string) => {
    // Todo `{chave}` do caminho vira o id do recurso do DONO. É assim que
    // a rota de dois ids (o par do portfólio) entra na mesma tabela.
    const path = route.path.replace(/\{(\w+)\}/g, (_, key: string) => {
      const id = owned[key];
      if (id === undefined) {
        throw new Error(`Recurso "${key}" não foi semeado.`);
      }
      return String(id);
    });
    const req = request(app.getHttpServer())
      [route.method](path)
      .set(auth(token));
    return route.body ? req.send(route.body) : req.send();
  };

  describe('o intruso não alcança recurso alheio', () => {
    it.each(
      ROUTES.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const),
    )('%s responde 404', async (_label, route) => {
      const response = await call(route, intruderToken);

      expect(response.status).toBe(404);
    });
  });

  /**
   * A OUTRA METADE, e sem ela a primeira não vale nada: um service que
   * respondesse 404 para todo mundo passaria em todos os testes acima.
   *
   * As rotas destrutivas vêm por último, na ordem da tabela, para que o
   * recurso ainda exista quando as não-destrutivas rodarem.
   */
  describe('o dono alcança os próprios recursos', () => {
    const naoDestrutivas = ROUTES.filter((r) => !r.destructive);
    const destrutivas = ROUTES.filter((r) => r.destructive);

    it.each(
      naoDestrutivas.map(
        (r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const,
      ),
    )('%s NÃO responde 404 para o dono', async (_label, route) => {
      const response = await call(route, ownerToken);

      expect(response.status).not.toBe(404);
    });

    it('as rotas destrutivas também respondem ao dono', async () => {
      for (const route of destrutivas) {
        const response = await call(route, ownerToken);

        expect({
          rota: `${route.method.toUpperCase()} ${route.path}`,
          status: response.status,
        }).not.toMatchObject({ status: 404 });
      }
    });
  });

  /**
   * META-TESTE: a tabela acima cobre TODA rota `:id` do projeto?
   *
   * Sem ele, uma rota nova nasceria descoberta em silêncio — e "descoberta
   * em silêncio" é o estado do qual este arquivo inteiro existe para sair.
   * Ele lê os controllers do código-fonte, não uma lista mantida à mão.
   */
  it('a tabela cobre todas as rotas :id dos controllers', () => {
    const cobertas = new Set(
      ROUTES.map((r) => `${r.method.toUpperCase()} ${canonical(r.path)}`),
    );
    const faltando = declaredResourceRoutes().filter(
      (route) => !cobertas.has(canonicalRoute(route)),
    );

    expect(faltando).toEqual([]);
  });
});

/**
 * Forma canônica para comparar a tabela com o que os controllers
 * declaram: todo parâmetro vira `:param`, venha ele como `{conta}` na
 * tabela, como `:id`/`:assetId` no decorator ou como um valor concreto
 * (`2026-10`) no caminho de teste.
 */
function canonical(path: string): string {
  return path
    .replace(/\{\w+\}/g, ':param')
    .replace(/:\w+/g, ':param')
    .replace(/\/\d{4}-\d{2}(?=\/|$)/g, '/:param');
}

function canonicalRoute(route: string): string {
  const [method, path] = route.split(' ');
  return `${method} ${canonical(path)}`;
}

/**
 * Rotas com parâmetro cuja isolação NÃO se prova com a forma deste
 * arquivo, e que por isso ficam de fora da tabela — nomeadas uma a uma,
 * nunca por padrão de nome.
 *
 * `/tax/assessments/:year` e `/tax/assessments/:year/:month` não carregam
 * id de recurso: o intruso que pede 2026 recebe A APURAÇÃO DELE, vazia.
 * Não existe "recurso alheio a alcançar", então exigir 404 afirmaria a
 * coisa errada — o correto ali é exigir CORPO VAZIO, que é outro teste.
 * Ficam registradas aqui para que a ausência seja decisão visível, e não
 * o silêncio de que este arquivo existe para sair.
 */
const NAO_COBERTAS_POR_OUTRA_FORMA = new Set([
  'GET /tax/assessments/:param',
  'GET /tax/assessments/:param/:param',
]);

/**
 * Varre os controllers e devolve "MÉTODO /caminho" de toda rota COM
 * PARÂMETRO — qualquer parâmetro, não uma lista de nomes conhecidos.
 *
 * Era `:(id|assetId|custodianId)`, e a lista de nomes é o próprio ponto
 * cego: rota nova com parâmetro de nome novo nascia invisível para o
 * meta-teste, que é exatamente o estado que ele existe para impedir.
 * Custou `DELETE /patrimony/snapshots/:month` e as duas de `:year` do
 * tax, encontradas só ao acrescentar a primeira delas.
 *
 * Agora qualquer parâmetro conta, e o que não entra na tabela precisa
 * estar em `NAO_COBERTAS_POR_OUTRA_FORMA` com a razão escrita.
 */
function declaredResourceRoutes(): string[] {
  const routes: string[] = [];

  for (const file of walk(join(__dirname, '..', '..'))) {
    if (!file.endsWith('.controller.ts')) continue;
    const source = readFileSync(file, 'utf8');
    const prefix = /@Controller\('([^']*)'\)/.exec(source)?.[1];
    if (prefix === undefined) continue;

    for (const match of source.matchAll(
      /@(Get|Post|Patch|Delete|Put)\('([^']*)'\)/g,
    )) {
      const [, method, path] = match;
      if (!/:\w/.test(path)) continue;
      const route = `${method.toUpperCase()} /${prefix}/${path}`;
      if (NAO_COBERTAS_POR_OUTRA_FORMA.has(canonicalRoute(route))) continue;
      routes.push(route);
    }
  }

  return [...new Set(routes)];
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === 'node_modules' || entry === 'dist') continue;
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}
