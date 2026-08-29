import {
  QuoteProviderClient,
  parseDailyCloses,
  parseQuote,
} from './quote-provider.client';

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

/**
 * Recorte do payload REAL do provedor para WEGE3 (medido em 29/08/2026,
 * `period1=1618963200&period2=1620518400&events=split`), com os pregões
 * em volta do desdobramento 2:1 de 28/04/2021. Os fechamentos são os que
 * vieram — já ajustados, que é o fato que o parse precisa preservar.
 */
const SERIE = (over: Record<string, unknown> = {}) => ({
  chart: {
    result: [
      {
        meta: {
          symbol: 'WEGE3.SA',
          currency: 'BRL',
          gmtoffset: -10800,
          firstTradeDate: 946900800,
          exchangeTimezoneName: 'America/Sao_Paulo',
        },
        timestamp: [1619528400, 1619614800, 1619701200],
        events: {
          splits: {
            '1619614800': {
              date: 1619614800,
              numerator: 2.0,
              denominator: 1.0,
              splitRatio: '2:1',
            },
          },
        },
        indicators: {
          quote: [{ close: [37.0099983215332, 36.5, 35.4900016784668] }],
        },
        ...over,
      },
    ],
  },
});

describe('parseDailyCloses', () => {
  it('lê fechamento e data no fuso do PREGÃO', () => {
    const serie = parseDailyCloses('WEGE3', SERIE());

    expect(serie.currency).toBe('BRL');
    expect(serie.closes.map((c) => c.date)).toEqual([
      '2021-04-27',
      '2021-04-28',
      '2021-04-29',
    ]);
    expect(serie.closes[0].close.toFixed(2)).toBe('37.01');
  });

  it('LÊ `events.splits` do provedor, invertendo para a notação da B3', () => {
    // O provedor DECLARA o evento. Não é inferido do degrau no preço —
    // papel que caiu 50% num dia produziria o mesmo degrau, e a série
    // deste fixture nem tem degrau, porque já vem ajustada.
    const [split] = parseDailyCloses('WEGE3', SERIE()).splits;

    expect(split).toEqual({
      date: '2021-04-28',
      // Yahoo publica `2:1` (ações que passo a ter); a B3 e o `Operation`
      // escrevem `1:2`. Inverter aqui é o que impede desdobramento virar
      // grupamento no consumidor.
      from: 1,
      to: 2,
      label: '2:1',
    });
  });

  it('lê `firstTradeDate` — é o que separa pré-IPO de sem histórico', () => {
    // As duas ausências dão a mesma lista vazia de fechamentos e pedem
    // razões opostas. Sem a data, a razão devolvida seria a errada em
    // metade dos casos, com cara de diagnóstico.
    expect(parseDailyCloses('WEGE3', SERIE()).firstTradeDate).toBe(
      '2000-01-03',
    );
  });

  it('provedor sem `firstTradeDate` devolve null, sem estourar', () => {
    const semData = parseDailyCloses(
      'WEGE3',
      SERIE({ meta: { currency: 'BRL', gmtoffset: -10800 } }),
    );
    expect(semData.firstTradeDate).toBeNull();
  });

  it('papel sem evento no período vem com lista vazia, não com erro', () => {
    const serie = parseDailyCloses('PETR4', SERIE({ events: {} }));
    expect(serie.splits).toEqual([]);
  });

  it('OMITE o dia sem fechamento, sem repetir, zerar ou tirar média', () => {
    const comBuraco = SERIE({
      indicators: { quote: [{ close: [37.0099983215332, null, 35.49] }] },
    });
    const serie = parseDailyCloses('WEGE3', comBuraco);

    expect(serie.closes.map((c) => c.date)).toEqual([
      '2021-04-27',
      '2021-04-29',
    ]);
  });

  it('RECUSA série que não veio em BRL', () => {
    expect(() =>
      parseDailyCloses('AAPL', SERIE({ meta: { currency: 'USD' } })),
    ).toThrow(/não em BRL/);
  });

  it('estoura sem `gmtoffset` em vez de adotar -10800', () => {
    // Adotar o deslocamento por conta própria acertaria hoje e erraria
    // calado num horário de verão futuro — com o pregão caindo no MÊS
    // errado, que é onde o fechamento de mês quebra.
    expect(() =>
      parseDailyCloses(
        'WEGE3',
        SERIE({ meta: { currency: 'BRL', gmtoffset: undefined } }),
      ),
    ).toThrow(/gmtoffset/);
  });

  it('estoura em arrays de tamanhos diferentes — são posicionais', () => {
    expect(() =>
      parseDailyCloses(
        'WEGE3',
        SERIE({ indicators: { quote: [{ close: [1, 2] }] } }),
      ),
    ).toThrow(/3 datas e 2 fechamentos/);
  });

  it('estoura em fechamento zero, negativo ou não numérico', () => {
    expect(() =>
      parseDailyCloses(
        'WEGE3',
        SERIE({ indicators: { quote: [{ close: [0, 1, 2] }] } }),
      ),
    ).toThrow(/fechamento inválido/);
  });

  it('estoura em série fora de ordem, em vez de reordenar em silêncio', () => {
    expect(() =>
      parseDailyCloses(
        'WEGE3',
        SERIE({ timestamp: [1619701200, 1619614800, 1619528400] }),
      ),
    ).toThrow(/fora de ordem/);
  });

  it('período sem pregão nenhum é série vazia, não erro', () => {
    const vazio = SERIE({
      timestamp: undefined,
      indicators: undefined,
      events: undefined,
    });
    delete (vazio.chart.result[0] as Record<string, unknown>).timestamp;
    delete (vazio.chart.result[0] as Record<string, unknown>).indicators;

    const serie = parseDailyCloses('WEGE3', vazio);
    expect(serie.closes).toEqual([]);
    expect(serie.splits).toEqual([]);
  });
});
