import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import Decimal from 'decimal.js';
import { PatrimonyService } from './patrimony.service';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  Operation,
  OperationType,
} from '../operations/entities/operation.entity';
import {
  FixedIncomeApplication,
  FixedIncomeIndexType,
  FixedIncomePaperType,
  FixedIncomeRateMode,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';
import { CdiSeriesService } from '../market-data/cdi-series.service';
import { cdiFixture } from '../market-data/cdi-series.fixture';
import { MarketIndexType } from '../market-data/entities/index-rate.entity';
import {
  PortfolioService,
  PortfolioPosition,
  PositionValuation,
} from '../portfolio/portfolio.service';
import { QuoteService } from '../market-data/quote.service';
import {
  PriceHistory,
  PriceHistoryService,
} from '../market-data/price-history.service';
import { ProviderSplit } from '../market-data/quote-provider.client';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';

import { SnapshotValuation } from './entities/patrimony-snapshot.entity';

const dec = (v: string) => new Decimal(v);

function asset(partial: Partial<Asset>): Asset {
  return {
    id: 1014,
    userId: 1047,
    ticker: 'PETR4',
    class: AssetClass.ACAO,
    ...partial,
  } as Asset;
}

function position(partial: Partial<PortfolioPosition>): PortfolioPosition {
  return {
    marketValue: null,
    marketPrice: null,
    yieldOnCost: null,
    priceAsOf: null,
    valuation: PositionValuation.COST,
    valuationReason: 'fixture sem cotação',
    corporateEventHint: null,
    asset: asset({}),
    custodian: { id: 1031, name: 'XP' } as Custodian,
    quantity: dec('0'),
    avgPrice: dec('0'),
    totalCost: dec('0'),
    ...partial,
  };
}

describe('PatrimonyService', () => {
  let service: PatrimonyService;
  let fixedIncomeRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let operationsRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let assetsRepo: { find: jest.Mock };
  let portfolioService: { listPositions: jest.Mock };
  let cdiSeries: { window: jest.Mock };
  let quotes: { getQuotes: jest.Mock };

  /** Query builder encadeável que devolve `rows`. */
  const stubQueryBuilder = (rows: unknown[] = []) => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  });

  const userId = 1047;
  let priceHistory: { load: jest.Mock };

  beforeEach(async () => {
    fixedIncomeRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      createQueryBuilder: jest.fn(() => stubQueryBuilder()),
    };
    operationsRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      createQueryBuilder: jest.fn(() => stubQueryBuilder()),
    };
    assetsRepo = { find: jest.fn().mockResolvedValue([]) };
    portfolioService = { listPositions: jest.fn().mockResolvedValue([]) };
    quotes = { getQuotes: jest.fn().mockResolvedValue(new Map()) };
    priceHistory = {
      load: jest.fn().mockResolvedValue(new PriceHistory(new Map(), [])),
    };
    cdiSeries = {
      window: jest.fn().mockResolvedValue({
        rates: cdiFixture('2025-01-01', 400),
        coverage: {
          indexType: MarketIndexType.CDI,
          from: '2025-01-01',
          through: '2026-08-25',
          coveredThrough: '2026-08-25',
          complete: true,
          businessDays: 400,
          source: 'BCB_SGS_12',
          note: 'fixture',
        },
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PatrimonyService,
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: fixedIncomeRepo,
        },
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: PortfolioService, useValue: portfolioService },
        { provide: CdiSeriesService, useValue: cdiSeries },
        { provide: QuoteService, useValue: quotes },
        { provide: PriceHistoryService, useValue: priceHistory },
      ],
    }).compile();

    service = moduleRef.get(PatrimonyService);
  });

  it('getCurrentTotal soma posições + renda fixa ativa', async () => {
    portfolioService.listPositions.mockResolvedValue([
      position({ totalCost: dec('1000.00') }),
      position({ totalCost: dec('2000.00') }),
    ]);
    fixedIncomeRepo.find.mockResolvedValue([
      {
        id: 1009,
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        rateMode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('1.00'),
        principal: dec('500.00'),
        applicationDate: '2025-01-01',
        status: FixedIncomeStatus.ATIVA,
      } as FixedIncomeApplication,
    ]);

    const { total } = await service.getCurrentTotal(userId);

    // 1000 + 2000 + (500 + rendimento pequeno) > 3500
    expect(total.greaterThan(3500)).toBe(true);
  });

  it('getCurrentTotal com carteira vazia retorna zero', async () => {
    const { total } = await service.getCurrentTotal(userId);
    expect(total.toFixed(2)).toBe('0.00');
  });

  it('getCompositionByClass agrupa por classe e calcula percentuais', async () => {
    const acao = asset({ id: 1003, class: AssetClass.ACAO });
    const cripto = asset({ id: 1004, class: AssetClass.CRIPTO });
    portfolioService.listPositions.mockResolvedValue([
      position({ asset: acao, totalCost: dec('6000.00') }),
      position({ asset: cripto, totalCost: dec('4000.00') }),
    ]);

    const composition = await service.getCompositionByClass(userId);

    const acaoEntry = composition.find((c) => c.assetClass === AssetClass.ACAO);
    const criptoEntry = composition.find(
      (c) => c.assetClass === AssetClass.CRIPTO,
    );
    expect(acaoEntry!.value).toBe('6000.00');
    expect(acaoEntry!.percentage).toBe('60.00');
    expect(criptoEntry!.value).toBe('4000.00');
    expect(criptoEntry!.percentage).toBe('40.00');
  });

  it('getCompositionByClass inclui RENDA_FIXA quando há aplicações ativas', async () => {
    fixedIncomeRepo.find.mockResolvedValue([
      {
        id: 1009,
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        rateMode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('1.00'),
        principal: dec('1000.00'),
        applicationDate: '2025-01-01',
        status: FixedIncomeStatus.ATIVA,
      } as FixedIncomeApplication,
    ]);

    const composition = await service.getCompositionByClass(userId);

    const rendaFixaEntry = composition.find(
      (c) => c.assetClass === AssetClass.RENDA_FIXA,
    );
    expect(rendaFixaEntry).toBeDefined();
    expect(rendaFixaEntry!.percentage).toBe('100.00');
  });
  describe('renda fixa indexada ao CDI no patrimônio', () => {
    const indexed = {
      id: 1011,
      paperType: FixedIncomePaperType.CDB,
      indexType: FixedIncomeIndexType.CDI,
      rateMode: FixedIncomeRateMode.INDEXED,
      contractedRate: null,
      indexPercentage: dec('115'),
      principal: dec('10000.00'),
      applicationDate: '2025-01-01',
      status: FixedIncomeStatus.ATIVA,
    } as unknown as FixedIncomeApplication;

    it('vale pelo produtório da série, não pelo principal', async () => {
      fixedIncomeRepo.find.mockResolvedValue([indexed]);

      const { total, coverageWarning } =
        await service.getFixedIncomeValuation(userId);

      expect(total.greaterThan(10000)).toBe(true);
      expect(coverageWarning).toBeNull();
    });

    it('consulta a série UMA vez para todas as aplicações indexadas', async () => {
      // Uma chamada por aplicação faria a tela Início bater N vezes no
      // Banco Central.
      fixedIncomeRepo.find.mockResolvedValue([
        indexed,
        { ...indexed, id: 1012, applicationDate: '2025-06-02' },
      ]);

      await service.getFixedIncomeValuation(userId);

      expect(cdiSeries.window).toHaveBeenCalledTimes(1);
      // A janela mais larga cobre todas; cada uma recorta a sua.
      expect(cdiSeries.window).toHaveBeenCalledWith(
        '2025-01-01',
        expect.any(String),
      );
    });

    it('série fora do ar NÃO derruba o patrimônio: cai no principal e AVISA', async () => {
      // Nas rotas de renda fixa o rendimento é a resposta e a série
      // indisponível vira 503. Aqui o número é um bloco da tela Início, e
      // derrubar o dashboard inteiro seria trocar um defeito pequeno por um
      // grande. O que não se faz é o silêncio.
      fixedIncomeRepo.find.mockResolvedValue([indexed]);
      cdiSeries.window.mockRejectedValueOnce(new Error('BCB fora do ar'));

      const { total, coverageWarning } =
        await service.getFixedIncomeValuation(userId);

      expect(total.toFixed(2)).toBe('10000.00');
      expect(coverageWarning).toContain('1 aplicação indexada');
      expect(coverageWarning).toContain('nada foi');
    });

    it('nunca vira zero nem some da soma quando a série falta', async () => {
      fixedIncomeRepo.find.mockResolvedValue([indexed]);
      cdiSeries.window.mockRejectedValueOnce(new Error('timeout'));

      const { total } = await service.getCurrentTotal(userId);

      expect(total.greaterThanOrEqualTo(10000)).toBe(true);
    });

    it('cobertura incompleta avisa e diz até quando a série alcançou', async () => {
      fixedIncomeRepo.find.mockResolvedValue([indexed]);
      cdiSeries.window.mockResolvedValueOnce({
        rates: cdiFixture('2025-01-01', 380),
        coverage: {
          indexType: MarketIndexType.CDI,
          from: '2025-01-01',
          through: '2026-08-25',
          coveredThrough: '2026-08-21',
          complete: false,
          businessDays: 380,
          source: 'BCB_SGS_12',
          note: 'fixture',
        },
      });

      const { coverageWarning } = await service.getFixedIncomeValuation(userId);

      expect(coverageWarning).toContain('21/08/2026');
    });

    it('sem aplicação indexada, não há aviso nem consulta de série', async () => {
      fixedIncomeRepo.find.mockResolvedValue([
        {
          id: 1009,
          paperType: FixedIncomePaperType.CDB,
          indexType: FixedIncomeIndexType.PREFIXADO,
          rateMode: FixedIncomeRateMode.RESOLVED,
          contractedRate: dec('12.00'),
          principal: dec('1000.00'),
          applicationDate: '2025-01-01',
          status: FixedIncomeStatus.ATIVA,
        } as FixedIncomeApplication,
      ]);

      const { coverageWarning } = await service.getFixedIncomeValuation(userId);

      expect(coverageWarning).toBeNull();
      expect(cdiSeries.window).not.toHaveBeenCalled();
    });
  });
  describe('a composição do total viaja no payload', () => {
    const comCotacao = (over = {}) =>
      position({
        totalCost: dec('1000.00'),
        marketValue: dec('1300.00'),
        marketPrice: dec('13.00'),
        priceAsOf: '2026-08-27T20:05:53.000Z',
        valuation: PositionValuation.MARKET,
        valuationReason: null,
        ...over,
      });

    it('soma a MERCADO o que tem preço e a CUSTO o que não tem', async () => {
      portfolioService.listPositions.mockResolvedValue([
        comCotacao(),
        position({ totalCost: dec('500.00') }), // sem cotação
      ]);

      const { total, composition } = await service.getCurrentTotal(userId);

      expect(total.toFixed(2)).toBe('1800.00'); // 1300 a mercado + 500 a custo
      expect(composition.pricedPositions).toBe(1);
      expect(composition.positionsAtCost).toBe(1);
    });

    it('declara que a renda fixa é sempre a MODELO', async () => {
      const { composition } = await service.getCurrentTotal(userId);

      // O total a mercado nunca será só "a mercado": renda fixa não tem
      // preço de mercado, e a tela precisa poder dizer isso.
      expect(composition.fixedIncome).toBe('MODEL');
      expect(composition.doesNotAnswer).toMatch(/Quanto eu aportei/);
    });

    it('o texto do answers MUDA quando há linha a custo', async () => {
      portfolioService.listPositions.mockResolvedValue([comCotacao()]);
      const todasCotadas = await service.getCurrentTotal(userId);
      expect(todasCotadas.composition.answers).not.toMatch(/CUSTO/);

      portfolioService.listPositions.mockResolvedValue([
        comCotacao(),
        position({ totalCost: dec('500.00') }),
      ]);
      const mista = await service.getCurrentTotal(userId);
      expect(mista.composition.answers).toMatch(/1 posição entrando a CUSTO/);
    });

    it('a idade do total é a cotação MAIS VELHA', async () => {
      portfolioService.listPositions.mockResolvedValue([
        comCotacao({ priceAsOf: '2026-08-27T20:05:53.000Z' }),
        comCotacao({ priceAsOf: '2026-08-25T20:05:53.000Z' }),
      ]);

      const { composition } = await service.getCurrentTotal(userId);

      // A mais nova diria que o número é fresco quando metade dele não é.
      expect(composition.oldestPriceAsOf).toBe('2026-08-25T20:05:53.000Z');
    });

    it('sem cotação nenhuma, o total é o mesmo de antes desta feature', async () => {
      // Degradação graciosa: o número não muda, o que muda é ele passar a
      // dizer que é a custo.
      portfolioService.listPositions.mockResolvedValue([
        position({ totalCost: dec('1000.00') }),
        position({ totalCost: dec('2000.00') }),
      ]);

      const { total, composition } = await service.getCurrentTotal(userId);

      expect(total.toFixed(2)).toBe('3000.00');
      expect(composition.pricedPositions).toBe(0);
      expect(composition.positionsAtCost).toBe(2);
      expect(composition.oldestPriceAsOf).toBeNull();
    });

    it('a classe fica MISTA quando tem papel cotado e papel sem cotação', async () => {
      const acao = asset({ id: 1, class: AssetClass.ACAO });
      portfolioService.listPositions.mockResolvedValue([
        comCotacao({ asset: acao }),
        position({ asset: acao, totalCost: dec('500.00') }),
      ]);

      const composicao = await service.getCompositionByClass(userId);
      const linha = composicao.find((c) => c.assetClass === AssetClass.ACAO)!;

      // Um rótulo único no total não conseguiria dizer isto.
      expect(linha.valuation).toBe('MISTA');
      expect(linha.value).toBe('1800.00');
    });
  });

  /**
   * A composição COM DATA DE CORTE é a que vai para a linha do snapshot.
   * Sem estes contadores, uma linha MARKET de AÇÃO com metade das posições
   * cotadas é indistinguível de uma inteiramente cotada.
   */
  describe('composição datada, que alimenta o snapshot', () => {
    const op = (over: Partial<Operation> = {}) =>
      ({
        id: 1,
        assetId: 1,
        custodianId: 1,
        type: 'BUY',
        quantity: dec('100'),
        unitPrice: dec('10.00'),
        fees: dec('0'),
        totalAmount: dec('1000.00'),
        operationDate: '2026-01-05',
        ...over,
      }) as unknown as Operation;

    const quote = (price: string, quotedAt: string) => ({
      ticker: 'PETR4',
      price: dec(price),
      quotedAt: new Date(quotedAt),
      source: 'YAHOO_CHART',
    });

    it('COST: tudo é COST, inclusive a renda fixa, e não há data de preço', async () => {
      operationsRepo.createQueryBuilder.mockReturnValue(
        stubQueryBuilder([op()]),
      );
      assetsRepo.find.mockResolvedValue([
        asset({ id: 1, ticker: 'PETR4', class: AssetClass.ACAO }),
      ]);
      fixedIncomeRepo.createQueryBuilder.mockReturnValue(
        stubQueryBuilder([{ principal: dec('500.00') }]),
      );

      const { byClass, oldestPriceAsOf } = await service.getCostCompositionAt(
        userId,
        '2026-07-31',
      );

      // Renda fixa entra pelo PRINCIPAL, e principal é aporte, não modelo.
      expect(byClass[AssetClass.RENDA_FIXA].valuation).toBe(
        SnapshotValuation.COST,
      );
      expect(byClass[AssetClass.ACAO].valuation).toBe(SnapshotValuation.COST);
      // Nenhum preço entrou, então não há data de preço a declarar.
      expect(oldestPriceAsOf).toBeNull();
    });

    it('MARKET: conta cotadas e a custo, e a classe fica MISTA', async () => {
      operationsRepo.createQueryBuilder.mockReturnValue(
        stubQueryBuilder([
          op({ assetId: 1, custodianId: 1 }),
          op({ id: 2, assetId: 2, custodianId: 1 }),
        ]),
      );
      assetsRepo.find.mockResolvedValue([
        asset({ id: 1, ticker: 'PETR4', class: AssetClass.ACAO }),
        asset({ id: 2, ticker: 'ZZZZ99', class: AssetClass.ACAO }),
      ]);
      quotes.getQuotes.mockResolvedValue(
        new Map([['PETR4', quote('13.00', '2026-09-14T20:00:00.000Z')]]),
      );

      const { byClass } = await service.getMarketCompositionAt(
        userId,
        '2026-07-31',
      );

      expect(byClass[AssetClass.ACAO]).toMatchObject({
        valuation: SnapshotValuation.MISTA,
        pricedPositions: 1,
        positionsAtCost: 1,
      });
      // 100 × 13 a mercado + 1000 a custo. Preço ausente nunca vira zero.
      expect(byClass[AssetClass.ACAO].value.toFixed(2)).toBe('2300.00');
    });

    it('MARKET: oldestPriceAsOf é a cotação MAIS VELHA', async () => {
      operationsRepo.createQueryBuilder.mockReturnValue(
        stubQueryBuilder([
          op({ assetId: 1, custodianId: 1 }),
          op({ id: 2, assetId: 2, custodianId: 2 }),
        ]),
      );
      assetsRepo.find.mockResolvedValue([
        asset({ id: 1, ticker: 'PETR4', class: AssetClass.ACAO }),
        asset({ id: 2, ticker: 'VALE3', class: AssetClass.ACAO }),
      ]);
      quotes.getQuotes.mockResolvedValue(
        new Map([
          ['PETR4', quote('13.00', '2026-09-14T20:00:00.000Z')],
          ['VALE3', quote('20.00', '2026-08-03T20:00:00.000Z')],
        ]),
      );

      const { oldestPriceAsOf } = await service.getMarketCompositionAt(
        userId,
        '2026-07-31',
      );

      // A mais NOVA diria que o número é fresco quando metade dele não é.
      expect(oldestPriceAsOf).toBe('2026-08-03');
    });

    it('MARKET: indexada sem série cai no principal e conta como CUSTO, não MODEL', async () => {
      fixedIncomeRepo.createQueryBuilder.mockReturnValue(
        stubQueryBuilder([
          {
            principal: dec('10000.00'),
            paperType: 'CDB',
            applicationDate: '2026-01-02',
            rateMode: FixedIncomeRateMode.INDEXED,
            indexPercentage: dec('115'),
          },
        ]),
      );
      cdiSeries.window.mockRejectedValue(new Error('BCB fora do ar'));

      const { byClass } = await service.getMarketCompositionAt(
        userId,
        '2026-07-31',
      );

      // Contar como MODEL faria a classe passar por apurada, e o
      // rendimento que falta sumiria sem nada acusando.
      expect(byClass[AssetClass.RENDA_FIXA]).toMatchObject({
        valuation: SnapshotValuation.COST,
        pricedPositions: 0,
        positionsAtCost: 1,
      });
      expect(byClass[AssetClass.RENDA_FIXA].value.toFixed(2)).toBe('10000.00');
    });
  });
});

describe('PatrimonyService.loadMarketHistory', () => {
  const userId = 1047;
  let service: PatrimonyService;
  let operationsRepo: { find: jest.Mock };
  let assetsRepo: { find: jest.Mock };
  let priceHistory: { load: jest.Mock };

  const acao = asset({ id: 1, ticker: 'WEGE3', class: AssetClass.ACAO });
  const cripto = asset({ id: 2, ticker: 'BTC', class: AssetClass.CRIPTO });

  const op = (partial: Partial<Operation>): Operation =>
    ({
      userId,
      assetId: acao.id,
      custodianId: 9,
      type: OperationType.BUY,
      operationDate: '2020-05-04',
      ...partial,
    }) as Operation;

  const wege = (splits: ProviderSplit[]) =>
    new PriceHistory(
      new Map([
        [
          'WEGE3',
          {
            ticker: 'WEGE3',
            currency: 'BRL',
            firstTradeDate: '2000-01-03',
            closes: [],
            splits,
          },
        ],
      ]),
      [],
    );

  const split = (date: string): ProviderSplit => ({
    date,
    from: 1,
    to: 2,
    label: '2:1',
  });

  beforeEach(async () => {
    operationsRepo = { find: jest.fn().mockResolvedValue([op({})]) };
    assetsRepo = { find: jest.fn().mockResolvedValue([acao, cripto]) };
    priceHistory = { load: jest.fn().mockResolvedValue(wege([])) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PatrimonyService,
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: { find: jest.fn(), findOne: jest.fn() },
        },
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: PortfolioService, useValue: { listPositions: jest.fn() } },
        { provide: CdiSeriesService, useValue: { window: jest.fn() } },
        { provide: QuoteService, useValue: { getQuotes: jest.fn() } },
        { provide: PriceHistoryService, useValue: priceHistory },
      ],
    }).compile();

    service = moduleRef.get(PatrimonyService);
  });

  it('pede o histórico desde a PRIMEIRA operação do papel', async () => {
    operationsRepo.find.mockResolvedValue([
      op({ operationDate: '2022-03-10' }),
      op({ operationDate: '2020-05-04' }),
    ]);

    await service.loadMarketHistory(userId, new Date('2026-08-29T00:00:00Z'));

    expect(priceHistory.load).toHaveBeenCalledWith(
      [{ ticker: 'WEGE3', since: '2020-05-04' }],
      new Date('2026-08-29T00:00:00Z'),
    );
  });

  it('NÃO pede histórico de cripto — a cotação viria em dólar', async () => {
    operationsRepo.find.mockResolvedValue([op({}), op({ assetId: cripto.id })]);

    await service.loadMarketHistory(userId, new Date('2026-08-29T00:00:00Z'));

    const [requests] = priceHistory.load.mock.calls[0] as [
      { ticker: string }[],
    ];
    expect(requests.map((r) => r.ticker)).toEqual(['WEGE3']);
  });

  it('acusa o split que o provedor declara e o ledger não tem', async () => {
    priceHistory.load.mockResolvedValue(wege([split('2021-04-28')]));

    const { unregisteredSplits } = await service.loadMarketHistory(
      userId,
      new Date('2026-08-29T00:00:00Z'),
    );

    expect(unregisteredSplits).toEqual([
      { ticker: 'WEGE3', date: '2021-04-28', ratio: '1:2' },
    ]);
  });

  it('não acusa o que ESTÁ lançado, mesmo com 3 dias de diferença', async () => {
    // A data do provedor é o pregão EX; a do ledger costuma ser a da
    // deliberação. A janela de ±5 dias existe para isso.
    operationsRepo.find.mockResolvedValue([
      op({}),
      op({
        type: OperationType.SPLIT,
        operationDate: '2021-04-25',
        splitRatioFrom: 1,
        splitRatioTo: 2,
      }),
    ]);
    priceHistory.load.mockResolvedValue(wege([split('2021-04-28')]));

    const { unregisteredSplits } = await service.loadMarketHistory(
      userId,
      new Date('2026-08-29T00:00:00Z'),
    );

    expect(unregisteredSplits).toEqual([]);
  });

  it('IGNORA split anterior à primeira compra — não havia posição para desdobrar', async () => {
    // Sem este corte, um papel comprado depois do desdobramento travaria
    // o backfill inteiro sem que houvesse nada a lançar.
    priceHistory.load.mockResolvedValue(wege([split('2018-04-25')]));

    const { unregisteredSplits } = await service.loadMarketHistory(
      userId,
      new Date('2026-08-29T00:00:00Z'),
    );

    expect(unregisteredSplits).toEqual([]);
  });
});

describe('PatrimonyService.getNetFlowsByMonth', () => {
  const userId = 1047;
  let service: PatrimonyService;
  let operationsRepo: { createQueryBuilder: jest.Mock };
  let fixedIncomeRepo: { createQueryBuilder: jest.Mock };

  const qb = (rows: unknown[]) => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  });

  const op = (partial: Partial<Operation>): Operation =>
    ({
      type: OperationType.BUY,
      operationDate: '2026-07-10',
      quantity: dec('100'),
      unitPrice: dec('30'),
      fees: dec('9.90'),
      ...partial,
    }) as Operation;

  async function build(
    operations: Operation[],
    aplicadas: unknown[] = [],
    resgatadas: unknown[] = [],
  ) {
    operationsRepo = { createQueryBuilder: jest.fn(() => qb(operations)) };
    let chamada = 0;
    fixedIncomeRepo = {
      createQueryBuilder: jest.fn(() =>
        qb(chamada++ === 0 ? aplicadas : resgatadas),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PatrimonyService,
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: fixedIncomeRepo,
        },
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: { find: jest.fn() } },
        { provide: PortfolioService, useValue: { listPositions: jest.fn() } },
        { provide: CdiSeriesService, useValue: { window: jest.fn() } },
        { provide: QuoteService, useValue: { getQuotes: jest.fn() } },
        { provide: PriceHistoryService, useValue: { load: jest.fn() } },
      ],
    }).compile();

    service = moduleRef.get(PatrimonyService);
    return service.getNetFlowsByMonth(userId, '2026-07-01', '2026-08-01');
  }

  it('compra entra com as TAXAS somadas — é o financeiro efetivo', async () => {
    // 100 × 30 + 9,90. Debitar 3.000 tiraria menos do que saiu, com erro
    // pequeno, silencioso e cumulativo — o mesmo cuidado do Bloco 3c.
    const flows = await build([op({})]);

    expect(flows.get('2026-07-01')?.toFixed(2)).toBe('3009.90');
  });

  it('venda sai com as taxas SUBTRAÍDAS, e com sinal negativo', async () => {
    const flows = await build([
      op({
        type: OperationType.SELL,
        quantity: dec('50'),
        unitPrice: dec('40'),
      }),
    ]);

    // −(50 × 40 − 9,90)
    expect(flows.get('2026-07-01')?.toFixed(2)).toBe('-1990.10');
  });

  it('agrupa por MÊS, numa consulta só para a série inteira', async () => {
    const flows = await build([
      op({}),
      op({
        operationDate: '2026-08-03',
        quantity: dec('10'),
        unitPrice: dec('20'),
        fees: null,
      }),
    ]);

    expect(flows.get('2026-07-01')?.toFixed(2)).toBe('3009.90');
    expect(flows.get('2026-08-01')?.toFixed(2)).toBe('200.00');
    // Uma consulta de operações para o intervalo inteiro, não uma por mês.
    expect(operationsRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
  });

  it('PEDE ao banco compra, venda e provento — evento corporativo fica fora', async () => {
    // O teste afirma que o service PEDE o filtro, que é o que um mock pode
    // provar; que a linha não volta, só o banco prova — e isso está medido
    // contra Postgres real.
    //
    // Split, grupamento e bonificação ficam fora porque não movem
    // dinheiro: mudam a quantidade de cotas, e o valor a mercado da
    // posição não muda por causa deles. Dividendo e JCP entram desde o
    // Bloco 4b — o caixa não faz parte de `V`, então o provento atravessa
    // a fronteira da carteira para fora, igual ao dinheiro de uma venda.
    await build([]);
    const builder = operationsRepo.createQueryBuilder.mock.results[0].value as {
      andWhere: jest.Mock;
    };
    const calls = builder.andWhere.mock.calls as [string, unknown][];
    const tipos = calls.find(([sql]) => sql.includes('o.type'));

    expect(tipos?.[1]).toEqual({
      types: [
        OperationType.BUY,
        OperationType.SELL,
        OperationType.DIVIDEND,
        OperationType.JCP,
      ],
    });
    // Explícito em vez de `arrayContaining`: os tipos que mudam a
    // quantidade de cotas não podem entrar por descuido num `IN` que já
    // cresceu uma vez.
    const pedidos = (tipos?.[1] as { types: OperationType[] }).types;
    expect(pedidos).not.toContain(OperationType.SPLIT);
    expect(pedidos).not.toContain(OperationType.REVERSE_SPLIT);
    expect(pedidos).not.toContain(OperationType.BONUS);
  });

  describe('provento (Bloco 4b)', () => {
    it('SAI da carteira, com o sinal da venda', async () => {
      const flows = await build([
        op({
          type: OperationType.DIVIDEND,
          operationDate: '2026-07-20',
          quantity: null,
          unitPrice: null,
          fees: null,
          totalAmount: dec('180'),
        }),
      ]);

      // Negativo: o dinheiro atravessou a fronteira da carteira para o
      // caixa, que está fora do patrimônio. Somar em vez de subtrair faria
      // o ganho do mês cair pelo DOBRO do provento.
      expect(flows.get('2026-07-01')?.toFixed(2)).toBe('-180.00');
    });

    it('usa a DATA-EX, não a de pagamento — que nem é consultada aqui', async () => {
      // A queda de preço acontece na data-ex, e é ela que os dois pontos da
      // série já enxergam pelo fechamento. Atribuir na data de pagamento
      // moveria o vazamento e o dobraria quando as duas cruzam a virada do
      // mês, que é o caso comum.
      const flows = await build([
        op({
          type: OperationType.JCP,
          operationDate: '2026-07-28',
          quantity: null,
          unitPrice: null,
          fees: null,
          totalAmount: dec('90'),
        }),
      ]);

      expect(flows.get('2026-07-01')?.toFixed(2)).toBe('-90.00');
      expect(flows.get('2026-08-01')).toBeUndefined();
    });

    it('não soma taxas: totalAmount já é o líquido creditado', async () => {
      const flows = await build([
        op({
          type: OperationType.DIVIDEND,
          operationDate: '2026-07-10',
          quantity: dec('999'),
          unitPrice: dec('999'),
          fees: dec('999'),
          totalAmount: dec('50'),
        }),
      ]);

      // Se a fórmula da compra escapasse para o provento, o valor viria de
      // quantidade × preço — número enorme e sem relação com o recebido.
      expect(flows.get('2026-07-01')?.toFixed(2)).toBe('-50.00');
    });
  });

  it('renda fixa: aplicação entra pelo principal, resgate sai pelo BRUTO', async () => {
    const flows = await build(
      [],
      [{ applicationDate: '2026-07-05', principal: dec('5000') }],
      [
        {
          redemptionDate: '2026-08-20',
          grossRedemptionValue: dec('5200'),
          principal: dec('5000'),
        },
      ],
    );

    expect(flows.get('2026-07-01')?.toFixed(2)).toBe('5000.00');
    // Bruto, porque é como a aplicação estava dentro de V. O IR retido vira
    // vazamento declarado, não um desconto chutado aqui.
    expect(flows.get('2026-08-01')?.toFixed(2)).toBe('-5200.00');
  });

  it('resgate sem valor gravado é IGNORADO, não vira zero', async () => {
    // Subtrair zero faria o ganho do mês absorver o resgate inteiro como
    // prejuízo.
    const flows = await build(
      [],
      [],
      [{ redemptionDate: '2026-08-20', grossRedemptionValue: null }],
    );

    expect(flows.get('2026-08-01')).toBeUndefined();
  });
});
