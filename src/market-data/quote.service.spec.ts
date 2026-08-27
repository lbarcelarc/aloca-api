import Decimal from 'decimal.js';
import { Repository } from 'typeorm';
import { QuoteService } from './quote.service';
import { AssetQuote } from './entities/asset-quote.entity';
import { QuoteProviderClient } from './quote-provider.client';

function fakeRepo(seed: Partial<AssetQuote>[] = []) {
  const rows = seed.map((r) => ({ ...r }) as AssetQuote);
  return {
    rows,
    // Aplica o `In` recebido: um fake que devolvesse tudo esconderia o
    // filtro, que é o mesmo defeito já catalogado neste projeto.
    find: jest.fn(({ where }: { where: { ticker: { value: string[] } } }) =>
      Promise.resolve(
        rows.filter((r) => where.ticker.value.includes(r.ticker)),
      ),
    ),
    create: jest.fn((data: Partial<AssetQuote>) => data),
    upsert: jest.fn((values: Partial<AssetQuote>[]) => {
      for (const v of values) {
        const i = rows.findIndex((r) => r.ticker === v.ticker);
        if (i >= 0) rows[i] = { ...rows[i], ...v };
        else rows.push(v as AssetQuote);
      }
      return Promise.resolve({});
    }),
  };
}

function build(repo: ReturnType<typeof fakeRepo>) {
  const provider = new QuoteProviderClient();
  const service = new QuoteService(
    repo as unknown as Repository<AssetQuote>,
    provider,
  );
  return { service, provider };
}

const quote = (ticker: string, price: string) => ({
  ticker,
  price: new Decimal(price),
  currency: 'BRL',
  quotedAt: new Date('2026-08-27T20:05:53.000Z'),
});

describe('QuoteService', () => {
  it('busca o que não tem e devolve indexado por ticker', async () => {
    const repo = fakeRepo();
    const { service, provider } = build(repo);
    jest
      .spyOn(provider, 'fetchQuote')
      .mockImplementation((t) => Promise.resolve(quote(t, '42.70')));

    const result = await service.getQuotes(['PETR4']);

    expect(result.get('PETR4')!.price.toFixed(2)).toBe('42.70');
    expect(repo.upsert).toHaveBeenCalled();
  });

  it('não busca de novo o que está dentro do TTL', async () => {
    const repo = fakeRepo([
      {
        ticker: 'PETR4',
        price: new Decimal('40'),
        currency: 'BRL',
        quotedAt: new Date(),
        fetchedAt: new Date(),
        source: 'YAHOO_CHART',
      },
    ]);
    const { service, provider } = build(repo);
    const spy = jest.spyOn(provider, 'fetchQuote');

    await service.getQuotes(['PETR4']);

    expect(spy).not.toHaveBeenCalled();
  });

  it('ticker desconhecido simplesmente NÃO ENTRA no mapa — nunca vira zero', async () => {
    // Quem não está no mapa é linha a custo declarada, lá em cima. Zero
    // aqui faria o patrimônio encolher sem nada ter sido vendido.
    const repo = fakeRepo();
    const { service, provider } = build(repo);
    jest.spyOn(provider, 'fetchQuote').mockResolvedValue(null);

    const result = await service.getQuotes(['ZZZZ99']);

    expect(result.has('ZZZZ99')).toBe(false);
    expect(result.size).toBe(0);
  });

  it('um ticker que falha não derruba os outros', async () => {
    const repo = fakeRepo();
    const { service, provider } = build(repo);
    jest.spyOn(provider, 'fetchQuote').mockImplementation((t) => {
      if (t === 'FALHA3') return Promise.reject(new Error('timeout'));
      return Promise.resolve(quote(t, '10.00'));
    });

    const result = await service.getQuotes(['PETR4', 'FALHA3', 'ITUB4']);

    expect([...result.keys()].sort()).toEqual(['ITUB4', 'PETR4']);
  });

  it('falha na consulta MANTÉM a cotação anterior, com a data dela', async () => {
    // Preço de ontem, declarado como de ontem, é melhor que nenhum preço
    // — e muito melhor que um preço inventado.
    const ontem = new Date('2026-08-26T20:00:00.000Z');
    const repo = fakeRepo([
      {
        ticker: 'PETR4',
        price: new Decimal('40'),
        currency: 'BRL',
        quotedAt: ontem,
        fetchedAt: ontem,
        source: 'YAHOO_CHART',
      },
    ]);
    const { service, provider } = build(repo);
    jest
      .spyOn(provider, 'fetchQuote')
      .mockRejectedValue(new Error('provedor fora do ar'));

    const result = await service.getQuotes(['PETR4']);

    expect(result.get('PETR4')!.price.toFixed(2)).toBe('40.00');
    expect(result.get('PETR4')!.quotedAt).toEqual(ontem);
  });

  it('não repete consulta para ticker duplicado no pedido', async () => {
    const repo = fakeRepo();
    const { service, provider } = build(repo);
    const spy = jest
      .spyOn(provider, 'fetchQuote')
      .mockImplementation((t) => Promise.resolve(quote(t, '5.00')));

    await service.getQuotes(['PETR4', 'petr4', 'PETR4']);

    expect(spy).toHaveBeenCalledTimes(1);
  });
});
