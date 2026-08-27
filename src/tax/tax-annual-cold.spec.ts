import '../common/testing/isolation-env.fake';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../app.module';
import { UniqueViolationFilter } from '../common/database/unique-violation.filter';

/**
 * O RELATÓRIO ANUAL COM A TABELA DE APURAÇÃO FRIA.
 *
 * É a única forma de provar esta correção. O defeito era uma CORRIDA
 * entre gravações concorrentes das mesmas linhas de
 * `tax_monthly_assessments`: só o Postgres recusa a segunda inserção com
 * `23505`, e só com a tabela vazia — com a linha já existente, todas as
 * execuções caem no UPDATE e o defeito some. Mock nenhum reproduz isso.
 *
 * O que se prova aqui, e a ordem importa:
 *
 * 1. **A PRIMEIRA chamada do ano responde 200.** Era 409, porque
 *    `getAnnualReport` disparava doze `getMonthlyReport` em `Promise.all`
 *    e cada um chamava `recalculate`.
 * 2. **Duas chamadas SIMULTÂNEAS respondem 200 as duas.** Fecha o caso
 *    que sobraria mesmo com o anual corrigido: o front pede o dashboard e
 *    a tela Fiscal ao mesmo tempo, e aí a concorrência não passa pelo
 *    anual. Quem resolve é o `ON CONFLICT` do `upsert`.
 *
 * O teste NÃO É VAZIO, e a medição de 27/08/2026 diz exatamente o que
 * cada metade sustenta — vale registrar porque contraria o palpite:
 *
 * - **Código original inteiro** (anual recalculando doze vezes E
 *   `findOne` -> `save`): **2 dos 3 falham**, inclusive o da primeira
 *   chamada do ano.
 * - **Só o `upsert` revertido** (anual já corrigido): **1 falha**, o das
 *   chamadas simultâneas — que é o caso que o anual corrigido não
 *   alcança.
 * - **Só o anual revertido** (com o `upsert` no lugar): **passam os
 *   três.**
 *
 * Ou seja, **quem fecha a corrida é o `ON CONFLICT`**, não o anual. O
 * anual recalcular uma vez continua valendo por outro motivo, medido e
 * não estimado: doze replays completos do ledger viravam um. A prova
 * DESSA metade é unitária, em `tax-report.service.spec.ts`
 * ("chama recalculate uma única vez"), porque contagem de chamada não é
 * coisa que o banco mostre.
 *
 * Roda só com `TEST_DATABASE_URL`, como os de constraint e os de
 * isolamento, e pela mesma razão: escrever no banco da aplicação por
 * acidente é o que não pode acontecer. Cada teste usa um usuário novo,
 * então a tabela de apuração DELE nasce sempre fria.
 *
 *   TEST_DATABASE_URL="$TESTURL" npm run test:tax-cold
 */
const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('GET /tax/report/annual com a apuração fria', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    // O filtro é parte do defeito: sem ele o 23505 sairia como 500. Com
    // ele, saía como 409 — e um 409 num GET parecia regra de negócio.
    app.useGlobalFilters(new UniqueViolationFilter());
    await app.init();

    dataSource = app.get(DataSource);
    const url = (dataSource.options as { url?: string }).url;
    if (url !== process.env.TEST_DATABASE_URL) {
      throw new Error(
        'A aplicação subiu contra outro banco que não o de teste. Abortando.',
      );
    }
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(
        `DELETE FROM users WHERE email LIKE '%@taxcold.test'`,
      );
    }
    await app?.close();
  });

  /**
   * Usuário novo com uma compra e uma venda: é o mínimo para a apuração
   * ter uma linha a gravar. Sem venda não há apuração, e sem apuração não
   * há linha para duas execuções disputarem — o teste passaria por
   * ausência de dado, que é a pior forma de passar.
   */
  async function seedUserWithSale(): Promise<string> {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const email = `cold-${Date.now()}-${Math.floor(
      process.hrtime()[1] / 1000,
    )}@taxcold.test`;

    const registered = await request(server)
      .post('/auth/register')
      .send({ email, password: 'S3nhaForte!23', name: 'Cold' })
      .expect(201);
    const token = (registered.body as { accessToken: string }).accessToken;
    const auth = { Authorization: `Bearer ${token}` };

    const custodian = await request(server)
      .post('/custodians')
      .set(auth)
      .send({ name: `XP ${email}` })
      .expect(201);
    const asset = await request(server)
      .post('/assets')
      .set(auth)
      .send({
        ticker: 'PETR4',
        name: 'Petrobras',
        class: 'ACAO',
        currency: 'BRL',
      })
      .expect(201);

    const ids = {
      assetId: (asset.body as { id: number }).id,
      custodianId: (custodian.body as { id: number }).id,
    };

    await request(server)
      .post('/operations')
      .set(auth)
      .send({
        ...ids,
        type: 'BUY',
        operationDate: '2026-01-05',
        quantity: '100',
        unitPrice: '34.90',
      })
      .expect(201);
    await request(server)
      .post('/operations')
      .set(auth)
      .send({
        ...ids,
        type: 'SELL',
        operationDate: '2026-02-10',
        quantity: '50',
        unitPrice: '40.00',
      })
      .expect(201);

    return token;
  }

  it('a PRIMEIRA chamada do ano responde 200, não 409', async () => {
    const token = await seedUserWithSale();
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const response = await request(server)
      .get('/tax/report/annual?year=2026')
      .set({ Authorization: `Bearer ${token}` });

    expect(response.status).toBe(200);
    // E respondeu de verdade: 50 x 40,00 vendidos no mês da venda.
    expect(
      (response.body as { stocks: { swing: { totalSold: string } } }).stocks
        .swing.totalSold,
    ).toBe('2000.00');
  }, 60_000);

  it('duas chamadas SIMULTÂNEAS na tabela fria respondem 200 as duas', async () => {
    const token = await seedUserWithSale();
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const auth = { Authorization: `Bearer ${token}` };

    const [anual, mensal] = await Promise.all([
      request(server).get('/tax/report/annual?year=2026').set(auth),
      request(server).get('/tax/report/monthly?year=2026&month=2').set(auth),
    ]);

    expect({ anual: anual.status, mensal: mensal.status }).toEqual({
      anual: 200,
      mensal: 200,
    });
  }, 60_000);

  it('a apuração não duplicou linha ao ser gravada em paralelo', async () => {
    const token = await seedUserWithSale();
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const auth = { Authorization: `Bearer ${token}` };

    await Promise.all([
      request(server).get('/tax/report/annual?year=2026').set(auth),
      request(server).get('/tax/report/annual?year=2026').set(auth),
      request(server).get('/tax/report/annual?year=2026').set(auth),
    ]);

    const duplicadas: { n: number }[] = await dataSource.query(
      `SELECT count(*)::int AS n FROM (
         SELECT 1 FROM tax_monthly_assessments
         GROUP BY "userId", "referenceMonth", "assetClass", modality
         HAVING count(*) > 1
       ) d`,
    );

    expect(duplicadas[0].n).toBe(0);
  }, 60_000);
});
