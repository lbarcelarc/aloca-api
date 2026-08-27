import { QuoteProviderClient, parseQuote } from './quote-provider.client';

const META = (over: Record<string, unknown> = {}) => ({
  chart: {
    result: [
      {
        meta: {
          symbol: 'PETR4.SA',
          currency: 'BRL',
          regularMarketPrice: 42.7,
          regularMarketTime: 1787861153,
          ...over,
        },
      },
    ],
  },
});

describe('parseQuote', () => {
  it('lê preço, moeda e o instante do PREGÃO', () => {
    const quote = parseQuote('PETR4', META());

    expect(quote.price.toFixed(2)).toBe('42.70');
    expect(quote.currency).toBe('BRL');
    // `quotedAt` é quando o mercado negociou, não quando perguntamos.
    expect(quote.quotedAt.toISOString()).toBe('2026-08-27T20:05:53.000Z');
  });

  it('RECUSA cotação que não veio em BRL', () => {
    // O sufixo `.SA` é palpite; um ticker que exista nos dois mercados
    // resolveria para o papel americano e o preço viria em dólar. Sem
    // câmbio no sistema, somar isso ao patrimônio seria erro grande,
    // silencioso e na direção otimista.
    expect(() => parseQuote('AAPL', META({ currency: 'USD' }))).toThrow(
      /não em BRL/,
    );
  });

  it('estoura em preço ausente, zero ou negativo — nunca vira zero', () => {
    expect(() =>
      parseQuote('X', META({ regularMarketPrice: undefined })),
    ).toThrow(/preço inválido/);
    expect(() => parseQuote('X', META({ regularMarketPrice: 0 }))).toThrow(
      /preço inválido/,
    );
    expect(() => parseQuote('X', META({ regularMarketPrice: -1 }))).toThrow(
      /preço inválido/,
    );
  });

  it('estoura em resposta sem a forma esperada', () => {
    expect(() => parseQuote('X', { chart: { result: null } })).toThrow(
      /sem `chart.result/,
    );
    expect(() => parseQuote('X', 'nada disso')).toThrow(/sem `chart.result/);
  });

  it('estoura em data de negociação inválida', () => {
    expect(() => parseQuote('X', META({ regularMarketTime: 'ontem' }))).toThrow(
      /data de negociação inválida/,
    );
  });
});

describe('QuoteProviderClient', () => {
  const client = () => new QuoteProviderClient();

  it('monta o símbolo com o sufixo da B3', async () => {
    const c = client();
    const urls: string[] = [];
    c.fetchImpl = (url: string) => {
      urls.push(url);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(META()),
      });
    };

    const quote = await c.fetchQuote('petr4');

    expect(urls[0]).toContain('PETR4.SA');
    expect(quote!.price.toFixed(2)).toBe('42.70');
  });

  it('404 do provedor devolve null — é resposta, não falha', async () => {
    // "Este papel não tem cotação" é definitivo e não adianta insistir;
    // "não consegui perguntar" é temporário. Quem chama trata diferente.
    const c = client();
    c.fetchImpl = () =>
      Promise.resolve({
        ok: false,
        status: 404,
        json: () => Promise.resolve({}),
      });

    await expect(c.fetchQuote('ZZZZ99')).resolves.toBeNull();
  });

  it('erro de consulta ESTOURA, em vez de virar "sem cotação"', async () => {
    const c = client();
    c.fetchImpl = () =>
      Promise.resolve({
        ok: false,
        status: 500,
        json: () => Promise.resolve({}),
      });

    await expect(c.fetchQuote('PETR4')).rejects.toThrow(/HTTP 500/);
  });
});
