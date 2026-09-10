import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DashboardService } from './dashboard.service';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { PatrimonySnapshotService } from '../patrimony/patrimony-snapshot.service';
import { TaxReportService } from '../tax/tax-report.service';
import { AssetClass } from '../assets/entities/asset.entity';

describe('DashboardService', () => {
  let service: DashboardService;
  let patrimonyService: {
    getCurrentTotal: jest.Mock;
    getCompositionByClass: jest.Mock;
    getFixedIncomeValuation: jest.Mock;
  };
  let snapshotService: { getLatestMarketGain: jest.Mock };
  let taxReportService: { getMonthlyReport: jest.Mock };

  const userId = 1047;

  const composition = [
    {
      assetClass: AssetClass.ACAO,
      value: '6000.00',
      percentage: '60.00',
    },
    {
      assetClass: AssetClass.RENDA_FIXA,
      value: '4000.00',
      percentage: '40.00',
    },
  ];

  const monthlyReport = {
    year: 2026,
    month: 7,
    referenceMonth: '2026-07-01',
    totalTaxDueViaDarf: '150.00',
    totalIrWithheldAtSource: '32.45',
    totalIofWithheld: '0.00',
    darfDueDate: '2026-08-31',
  };

  beforeEach(async () => {
    patrimonyService = {
      getCurrentTotal: jest.fn().mockResolvedValue({
        total: new Decimal('10000.00'),
        basis: 'MARKET',
        composition: {
          pricedPositions: 1,
          positionsAtCost: 0,
          fixedIncome: 'MODEL',
          oldestPriceAsOf: '2026-08-27T21:00:00.000Z',
          answers: 'fixture',
          doesNotAnswer: 'fixture',
        },
        fixedIncomeCoverageWarning: null,
      }),
      getCompositionByClass: jest.fn().mockResolvedValue(composition),
      getFixedIncomeValuation: jest.fn().mockResolvedValue({
        total: new Decimal('4000.00'),
        coverageWarning: null,
      }),
    };
    snapshotService = {
      getLatestMarketGain: jest.fn().mockResolvedValue(null),
    };
    taxReportService = {
      getMonthlyReport: jest.fn().mockResolvedValue(monthlyReport),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: PatrimonyService, useValue: patrimonyService },
        { provide: PatrimonySnapshotService, useValue: snapshotService },
        { provide: TaxReportService, useValue: taxReportService },
      ],
    }).compile();

    service = moduleRef.get(DashboardService);
  });

  it('repassa patrimônio total com escala fixa de 2 casas', async () => {
    patrimonyService.getCurrentTotal.mockResolvedValue({
      total: new Decimal('6711.228402754947482'),
      basis: 'MARKET',
      composition: {
        pricedPositions: 0,
        positionsAtCost: 0,
        fixedIncome: 'MODEL',
        oldestPriceAsOf: null,
        answers: 'fixture',
        doesNotAnswer: 'fixture',
      },
      fixedIncomeCoverageWarning: null,
    });

    const result = await service.getSummary(userId);

    expect(result.totalPatrimony).toBe('6711.23');
  });

  it('repassa a composição por classe como veio do PatrimonyService', async () => {
    const result = await service.getSummary(userId);

    expect(result.compositionByClass).toEqual(composition);
    expect(patrimonyService.getCompositionByClass).toHaveBeenCalledWith(userId);
  });

  it('projeta só os quatro campos fiscais que a tela usa', async () => {
    const result = await service.getSummary(userId);

    expect(result.taxLastMonth).toEqual({
      referenceMonth: '2026-07-01',
      totalTaxDueViaDarf: '150.00',
      totalIrWithheldAtSource: '32.45',
      darfDueDate: '2026-08-31',
    });
  });

  it('consulta o relatório do MÊS ANTERIOR, não o corrente', async () => {
    // Move só os PONTEIROS sobre o relógio global — `useRealTimers` aqui
    // DESCONGELARIA o arquivo do teste seguinte em diante. O retorno ao ponto
    // é automático (ver `test-setup.ts`).
    jest.setSystemTime(new Date('2026-08-20T12:00:00Z'));
    await service.getSummary(userId);

    expect(taxReportService.getMonthlyReport).toHaveBeenCalledWith(
      userId,
      2026,
      7,
    );
  });

  it('vira o ano quando o mês corrente é janeiro', async () => {
    // Move só os PONTEIROS sobre o relógio global — `useRealTimers` aqui
    // DESCONGELARIA o arquivo do teste seguinte em diante. O retorno ao ponto
    // é automático (ver `test-setup.ts`).
    jest.setSystemTime(new Date('2026-01-10T12:00:00Z'));
    await service.getSummary(userId);

    expect(taxReportService.getMonthlyReport).toHaveBeenCalledWith(
      userId,
      2025,
      12,
    );
  });

  /**
   * O requisito que mais importa aqui: a tela Início não pode ficar em
   * branco porque a apuração fiscal falhou.
   */
  it('devolve taxLastMonth null sem propagar quando a apuração falha', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    taxReportService.getMonthlyReport.mockRejectedValue(
      new Error('assessment indisponível'),
    );

    const result = await service.getSummary(userId);

    expect(result.taxLastMonth).toBeNull();
    expect(result.totalPatrimony).toBe('10000.00');
    expect(result.compositionByClass).toEqual(composition);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('devolve resposta plana, sem invólucro "data" e sem campo de rebalance', async () => {
    const result = await service.getSummary(userId);

    expect(Object.keys(result).sort()).toEqual([
      'compositionByClass',
      'fixedIncomeCoverageWarning',
      'generatedAt',
      'monthlyGain',
      'patrimonyBasis',
      'patrimonyComposition',
      'taxLastMonth',
      'totalPatrimony',
    ]);
    expect(result).not.toHaveProperty('data');
    expect(result).not.toHaveProperty('rebalance');
  });

  it('carimba generatedAt em ISO-8601', async () => {
    const result = await service.getSummary(userId);

    expect(result.generatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
  });
  describe('aviso de cobertura da renda fixa indexada', () => {
    it('sai null quando não há nada a avisar', async () => {
      const summary = await service.getSummary(userId);

      expect(summary.fixedIncomeCoverageWarning).toBeNull();
    });

    it('repassa o aviso vindo do MESMO cálculo que alimenta o total', async () => {
      // O número continua real (o apurado até onde a série alcança, nunca
      // zero); o aviso é o que impede que ele seja lido como definitivo.
      patrimonyService.getFixedIncomeValuation.mockResolvedValueOnce({
        total: new Decimal('4000.00'),
        coverageWarning: 'a série está publicada até 21/08/2026',
      });

      const summary = await service.getSummary(userId);

      expect(summary.totalPatrimony).toBe('10000.00');
      expect(summary.fixedIncomeCoverageWarning).toContain('21/08/2026');
    });
  });

  /**
   * O GANHO DO MÊS NA INÍCIO.
   *
   * Ele não é calculado aqui, e é essa a garantia: o `DashboardModule` só
   * compõe resultados prontos. Derivá-lo do último ponto da série criaria uma
   * segunda fonte de verdade para o mesmo número que o gráfico mostra — e as
   * quatro recusas continuariam vivendo só do outro lado.
   */
  describe('ganho do mês', () => {
    const ganho = (over: Record<string, unknown> = {}) => ({
      referenceMonth: '2026-07-01',
      gain: {
        previousMonth: '2026-06-01',
        startValue: new Decimal('10000.00'),
        endValue: new Decimal('11500.00'),
        netFlow: new Decimal('1000.00'),
        value: new Decimal('500.00'),
        refusedBecause: null,
        percent: new Decimal('4.62'),
        percentRefusedBecause: null,
        doesNotAnswer: 'O ganho não inclui dividendos e JCP.',
        ...over,
      },
    });

    it('repassa o ganho COMO VEIO, sem recalcular nada', async () => {
      snapshotService.getLatestMarketGain.mockResolvedValue(ganho());

      const result = await service.getSummary(userId);

      expect(result.monthlyGain!.referenceMonth).toBe('2026-07-01');
      expect(result.monthlyGain!.gain.value!.toFixed(2)).toBe('500.00');
      // O total do patrimônio é outro número, de outra fonte: o ganho não
      // pode ser derivado dele.
      expect(snapshotService.getLatestMarketGain).toHaveBeenCalledWith(userId);
    });

    it('a RECUSA viaja inteira, com o bloco presente e o valor nulo', async () => {
      // Bloco ausente e bloco com valor nulo são estados diferentes: o
      // primeiro é "não há série a mercado", o segundo é "há, e a comparação
      // não é honesta" — e só o segundo tem uma frase a mostrar.
      snapshotService.getLatestMarketGain.mockResolvedValue(
        ganho({
          value: null,
          refusedBecause: 'A composição mudou entre os pontos.',
        }),
      );

      const result = await service.getSummary(userId);

      expect(result.monthlyGain).not.toBeNull();
      expect(result.monthlyGain!.gain.value).toBeNull();
      expect(result.monthlyGain!.gain.refusedBecause).toMatch(/composição/);
    });

    it('a ressalva do provento sai mesmo quando HÁ ganho', async () => {
      snapshotService.getLatestMarketGain.mockResolvedValue(ganho());

      const result = await service.getSummary(userId);

      expect(result.monthlyGain!.gain.doesNotAnswer).toMatch(/dividendos/);
    });

    it('sem série a mercado o campo é null, e isso não é erro', async () => {
      const result = await service.getSummary(userId);
      expect(result.monthlyGain).toBeNull();
    });

    /**
     * A MESMA POLÍTICA do resumo fiscal: o ganho é UM bloco, e derrubar a
     * primeira tela do app porque ele falhou seria trocar um defeito pequeno
     * por um grande.
     */
    it('falha no ganho NÃO derruba o dashboard', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      snapshotService.getLatestMarketGain.mockRejectedValue(new Error('boom'));

      const result = await service.getSummary(userId);

      expect(result.monthlyGain).toBeNull();
      expect(result.totalPatrimony).toBe('10000.00');
      expect(result.compositionByClass).toHaveLength(2);
    });

    /**
     * ⚠️ ESTE TESTE AFIRMAVA O CONTRÁRIO, e a inversão é deliberada.
     *
     * Ele dizia "NÃO devolve porcentagem: rentabilidade é outra conta",
     * porque a razão herdava os vazamentos do ganho escondidos atrás de um
     * número que parece exato — e o pior deles era o provento, que em
     * carteira brasileira sai todo mês.
     *
     * **A premissa caiu quando o provento entrou no ganho** (Bloco 4b): o
     * provento lançado passou a ser descontado do `netFlow`, então o viés
     * que contaminava a razão diminuiu. Não sumiu — provento NÃO lançado
     * continua vazando, e é por isso que o `doesNotAnswer` continua saindo
     * em todo ponto, inclusive nos que têm porcentagem.
     *
     * Não é regra afrouxada: é a razão dela que deixou de valer no tamanho
     * em que valia. O que substituiu a recusa geral foi uma recusa
     * ESPECÍFICA (a quinta, do tempo de exposição) mais a ressalva que
     * declara o que a taxa ainda não vê.
     */
    it('devolve a porcentagem, e o doesNotAnswer continua junto', async () => {
      snapshotService.getLatestMarketGain.mockResolvedValue(ganho());

      const result = await service.getSummary(userId);

      expect(result.monthlyGain!.gain.percent?.toFixed(2)).toBe('4.62');
      // A ressalva do vazamento é o que torna a porcentagem defensável.
      expect(result.monthlyGain!.gain.doesNotAnswer).toBeTruthy();
    });
  });
});
