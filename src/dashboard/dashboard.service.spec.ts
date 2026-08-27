import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DashboardService } from './dashboard.service';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { TaxReportService } from '../tax/tax-report.service';
import { AssetClass } from '../assets/entities/asset.entity';

describe('DashboardService', () => {
  let service: DashboardService;
  let patrimonyService: {
    getCurrentTotal: jest.Mock;
    getCompositionByClass: jest.Mock;
    getFixedIncomeValuation: jest.Mock;
  };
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
    taxReportService = {
      getMonthlyReport: jest.fn().mockResolvedValue(monthlyReport),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: PatrimonyService, useValue: patrimonyService },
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
    jest.useFakeTimers().setSystemTime(new Date('2026-08-20T12:00:00Z'));
    try {
      await service.getSummary(userId);
    } finally {
      jest.useRealTimers();
    }

    expect(taxReportService.getMonthlyReport).toHaveBeenCalledWith(
      userId,
      2026,
      7,
    );
  });

  it('vira o ano quando o mês corrente é janeiro', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-10T12:00:00Z'));
    try {
      await service.getSummary(userId);
    } finally {
      jest.useRealTimers();
    }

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
        coverageWarning: 'a série está publicada até 2026-08-21',
      });

      const summary = await service.getSummary(userId);

      expect(summary.totalPatrimony).toBe('10000.00');
      expect(summary.fixedIncomeCoverageWarning).toContain('2026-08-21');
    });
  });
});
