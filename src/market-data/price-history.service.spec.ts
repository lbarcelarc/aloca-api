import Decimal from 'decimal.js';
import {
  PriceHistory,
  PriceHistoryGapReason,
  PriceHistoryService,
} from './price-history.service';
import {
  DailyCloseSeries,
  ProviderSplit,
  QuoteProviderClient,
} from './quote-provider.client';

const SPLIT_2: ProviderSplit = {
  date: '2021-04-28',
  from: 1,
  to: 2,
  label: '2:1',
};

const serie = (over: Partial<DailyCloseSeries> = {}): DailyCloseSeries => ({
  ticker: 'WEGE3',
  currency: 'BRL',
  firstTradeDate: '2000-01-03',
  closes: [
    { date: '2021-04-27', close: new Decimal('37.01') },
    { date: '2021-04-28', close: new Decimal('36.50') },
    { date: '2021-04-29', close: new Decimal('35.49') },
  ],
  splits: [SPLIT_2],
  ...over,
});

const history = (over: Partial<DailyCloseSeries> = {}) =>
  new PriceHistory(new Map([['WEGE3', serie(over)]]), []);

describe('PriceHistory.priceAt', () => {
  it('desfaz o ajuste do provedor no ponto ANTERIOR ao split', () => {
    // O fechamento vem nas ações de hoje (37,01); o pregão real de
    // 27/04/2021 foi 74,02, e é ele que multiplica a quantidade que o
    // ledger tinha naquela data.
    const lookup = history().priceAt('WEGE3', '2021-04-27');

    expect(lookup.found).toBe(true);
    if (!lookup.found) return;
    expect(lookup.price.toFixed(2)).toBe('74.02');
    expect(lookup.priceAsOf).toBe('2021-04-27');
  });

  it('NÃO aplica o split do PRÓPRIO dia do corte', () => {
    // O fechamento de 28/04 já é o primeiro pregão na proporção nova.
    // Aplicar o ajuste de novo dobraria o ponto — 100% de erro num ponto
    // só da série, que é o tipo de número que passa despercebido porque
    // "subiu bem naquele mês".
    const lookup = history().priceAt('WEGE3', '2021-04-28');

    expect(lookup.found).toBe(true);
    if (!lookup.found) return;
    expect(lookup.price.toFixed(2)).toBe('36.50');
  });

  it('usa o ÚLTIMO pregão anterior ao corte quando a data cai em fim de semana', () => {
    // 01/05/2021 é sábado. Exigir fechamento na data exata faria o mês
    // inteiro cair a custo por causa do calendário, e `priceAsOf` é o que
    // impede a aproximação de ser silenciosa.
    const lookup = history().priceAt('WEGE3', '2021-05-01');

    expect(lookup.found).toBe(true);
    if (!lookup.found) return;
    expect(lookup.priceAsOf).toBe('2021-04-29');
    expect(lookup.price.toFixed(2)).toBe('35.49');
  });

  it('PRÉ-IPO tem razão própria, e ela não pede providência', () => {
    const lookup = history({ firstTradeDate: '2021-06-15' }).priceAt(
      'WEGE3',
      '2019-03-31',
    );

    expect(lookup.found).toBe(false);
    if (lookup.found) return;
    expect(lookup.reason).toBe(PriceHistoryGapReason.NOT_LISTED_YET);
    expect(lookup.note).toMatch(/não há preço anterior a buscar/);
  });

  it('papel que já existia e não tem fechamento é OUTRA razão', () => {
    // Mesma lista vazia de fechamentos, diagnóstico oposto: aqui a
    // ausência é do provedor (deslistagem, troca de ticker), e é a que
    // pede conferir o cadastro.
    const lookup = history({ closes: [] }).priceAt('WEGE3', '2026-07-31');

    expect(lookup.found).toBe(false);
    if (lookup.found) return;
    expect(lookup.reason).toBe(PriceHistoryGapReason.NO_HISTORY);
    expect(lookup.note).toMatch(/deslistagem, troca de ticker/);
  });

  it('sem `firstTradeDate` a distinção some, e a razão vira a genérica', () => {
    const lookup = history({ firstTradeDate: null, closes: [] }).priceAt(
      'WEGE3',
      '2019-03-31',
    );

    expect(lookup.found).toBe(false);
    if (lookup.found) return;
    expect(lookup.reason).toBe(PriceHistoryGapReason.NO_HISTORY);
  });
});

describe('PriceHistory.splitsSince', () => {
  it('corta pela data da primeira operação de quem chama', () => {
    // Split anterior à primeira compra não é lacuna do ledger — não havia
    // posição para desdobrar —, e tratá-lo como lacuna travaria um
    // backfill legítimo sem nada a lançar para destravar.
    expect(history().splitsSince('WEGE3', '2021-06-01')).toEqual([]);
    expect(history().splitsSince('WEGE3', '2020-01-01')).toEqual([SPLIT_2]);
  });
});

describe('PriceHistoryService.load', () => {
  const build = () => {
    const fetchDailyCloses = jest.fn();
    const provider = { fetchDailyCloses } as unknown as QuoteProviderClient;
    return { fetchDailyCloses, service: new PriceHistoryService(provider) };
  };

  it('404 vira UNKNOWN_TICKER, e não derruba os outros papéis', async () => {
    const { fetchDailyCloses, service } = build();
    fetchDailyCloses.mockImplementation((ticker: string) =>
      ticker === 'XPTO3' ? null : serie({ ticker }),
    );

    const loaded = await service.load(
      [
        { ticker: 'WEGE3', since: '2020-01-01' },
        { ticker: 'XPTO3', since: '2020-01-01' },
      ],
      new Date('2026-08-29T00:00:00Z'),
    );

    expect(loaded.priceAt('WEGE3', '2021-04-29').found).toBe(true);
    const gap = loaded.priceAt('XPTO3', '2021-04-29');
    expect(gap.found).toBe(false);
    if (gap.found) return;
    expect(gap.reason).toBe(PriceHistoryGapReason.UNKNOWN_TICKER);
  });

  it('falha de consulta é TEMPORÁRIA, e diz isso', async () => {
    const { fetchDailyCloses, service } = build();
    fetchDailyCloses.mockRejectedValue(new Error('timeout'));

    const loaded = await service.load(
      [{ ticker: 'WEGE3', since: '2020-01-01' }],
      new Date('2026-08-29T00:00:00Z'),
    );

    const gap = loaded.priceAt('WEGE3', '2021-04-29');
    expect(gap.found).toBe(false);
    if (gap.found) return;
    expect(gap.reason).toBe(PriceHistoryGapReason.PROVIDER_UNAVAILABLE);
    expect(gap.note).toMatch(/mais tarde/);
  });

  it('busca até HOJE, não até o corte: split posterior também ajusta o passado', async () => {
    const { fetchDailyCloses, service } = build();
    fetchDailyCloses.mockResolvedValue(serie());
    const hoje = new Date('2026-08-29T00:00:00Z');

    await service.load([{ ticker: 'WEGE3', since: '2020-01-01' }], hoje);

    expect(fetchDailyCloses).toHaveBeenCalledWith(
      'WEGE3',
      new Date('2020-01-01T00:00:00Z'),
      hoje,
    );
  });

  it('o mesmo papel em duas corretoras vira UMA busca, pela data mais antiga', async () => {
    const { fetchDailyCloses, service } = build();
    fetchDailyCloses.mockResolvedValue(serie());

    await service.load(
      [
        { ticker: 'WEGE3', since: '2021-03-01' },
        { ticker: 'WEGE3', since: '2020-05-04' },
      ],
      new Date('2026-08-29T00:00:00Z'),
    );

    expect(fetchDailyCloses).toHaveBeenCalledTimes(1);
    expect(fetchDailyCloses).toHaveBeenCalledWith(
      'WEGE3',
      new Date('2020-05-04T00:00:00Z'),
      expect.any(Date),
    );
  });
});
