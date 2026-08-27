import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import Decimal from 'decimal.js';
import { TaxReportService } from './tax-report.service';
import { TaxService } from './tax.service';
import {
  TaxAssetClass,
  TaxModality,
  TaxMonthlyAssessment,
} from './entities/tax-monthly-assessment.entity';
import {
  FixedIncomeApplication,
  FixedIncomePaperType,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';
import { buildAnnualTaxReportCsv } from './utils/tax-report-csv.util';

const dec = (v: string) => new Decimal(v);

function assessment(
  partial: Partial<TaxMonthlyAssessment> & {
    assetClass: TaxAssetClass;
    modality: TaxModality;
  },
): TaxMonthlyAssessment {
  return {
    id: 1013,
    userId: 1047,
    referenceMonth: '2026-03-01',
    totalSold: dec('0'),
    grossResult: dec('0'),
    isExempt: false,
    lossCarriedForward: dec('0'),
    taxableGain: dec('0'),
    taxDue: dec('0'),
    lossCarriedToNextMonth: dec('0'),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  } as TaxMonthlyAssessment;
}

function redemption(
  partial: Partial<FixedIncomeApplication>,
): FixedIncomeApplication {
  return {
    id: 1009,
    userId: 1047,
    custodianId: 1031,
    paperType: FixedIncomePaperType.CDB,
    principal: dec('10000.00'),
    applicationDate: '2025-01-01',
    status: FixedIncomeStatus.RESGATADA,
    redemptionDate: '2026-03-15',
    grossRedemptionValue: dec('10500.00'),
    iofWithheld: dec('0'),
    irWithheld: dec('75.00'),
    netRedemptionValue: dec('10425.00'),
    ...partial,
  } as FixedIncomeApplication;
}

describe('TaxReportService', () => {
  let service: TaxReportService;
  let taxServiceMock: {
    getMonth: jest.Mock;
    readMonth: jest.Mock;
    recalculate: jest.Mock;
  };
  let fixedIncomeRepo: { find: jest.Mock };

  const userId = 1047;

  beforeEach(async () => {
    // `readMonth` é o que o relatório usa desde que o anual passou a
    // recalcular UMA vez; `getMonth` continua no mock porque é o caminho
    // das rotas de mês isolado.
    const readMonth = jest.fn().mockResolvedValue([]);
    taxServiceMock = {
      getMonth: readMonth,
      readMonth,
      recalculate: jest.fn().mockResolvedValue([]),
    };
    fixedIncomeRepo = { find: jest.fn().mockResolvedValue([]) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        TaxReportService,
        { provide: TaxService, useValue: taxServiceMock },
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: fixedIncomeRepo,
        },
      ],
    }).compile();

    service = moduleRef.get(TaxReportService);
  });

  it('mês com as três classes tendo movimento simultâneo', async () => {
    taxServiceMock.getMonth.mockResolvedValueOnce([
      assessment({
        assetClass: TaxAssetClass.ACOES,
        modality: TaxModality.SWING,
        totalSold: dec('25000.00'),
        grossResult: dec('3000.00'),
        taxDue: dec('450.00'),
      }),
      assessment({
        assetClass: TaxAssetClass.ACOES,
        modality: TaxModality.DAY,
        totalSold: dec('5000.00'),
        grossResult: dec('500.00'),
        taxDue: dec('100.00'),
      }),
      assessment({
        assetClass: TaxAssetClass.CRYPTO,
        modality: TaxModality.UNIFIED,
        totalSold: dec('40000.00'),
        grossResult: dec('4000.00'),
        taxDue: dec('600.00'),
      }),
    ]);
    fixedIncomeRepo.find.mockResolvedValueOnce([
      redemption({
        redemptionDate: '2026-03-10',
        irWithheld: dec('75.00'),
        iofWithheld: dec('0'),
      }),
    ]);

    const report = await service.getMonthlyReport(userId, 2026, 3);

    expect(report.stocks.swing?.taxDue).toBe('450.00');
    expect(report.stocks.day?.taxDue).toBe('100.00');
    expect(report.crypto?.taxDue).toBe('600.00');
    expect(report.fixedIncome.redemptions).toHaveLength(1);
    expect(report.totalTaxDueViaDarf).toBe('1150.00'); // 450+100+600
    expect(report.totalIrWithheldAtSource).toBe('75.00');
    expect(report.darfDueDate).toBe('2026-04-30');
  });

  it('mês só com renda fixa: ações e cripto ficam null, sem quebrar', async () => {
    taxServiceMock.getMonth.mockResolvedValueOnce([]); // nenhuma apuração de ações/cripto
    fixedIncomeRepo.find.mockResolvedValueOnce([
      redemption({ redemptionDate: '2026-05-20' }),
    ]);

    const report = await service.getMonthlyReport(userId, 2026, 5);

    expect(report.stocks.swing).toBeNull();
    expect(report.stocks.day).toBeNull();
    expect(report.crypto).toBeNull();
    expect(report.fixedIncome.redemptions).toHaveLength(1);
    expect(report.totalTaxDueViaDarf).toBe('0.00');
    expect(report.totalIrWithheldAtSource).toBe('75.00');
  });

  it('ano com meses isentos misturados com meses tributados: soma correta e prejuízo remanescente', async () => {
    taxServiceMock.getMonth.mockImplementation(
      (_userId: string, _year: number, month: number) => {
        if (month === 1) {
          // janeiro: swing isento
          return Promise.resolve([
            assessment({
              assetClass: TaxAssetClass.ACOES,
              modality: TaxModality.SWING,
              totalSold: dec('10000.00'),
              grossResult: dec('1000.00'),
              isExempt: true,
              taxDue: dec('0.00'),
              lossCarriedToNextMonth: dec('0.00'),
            }),
          ]);
        }
        if (month === 6) {
          // junho: swing tributado, deixa prejuízo remanescente pro fim do ano
          return Promise.resolve([
            assessment({
              assetClass: TaxAssetClass.ACOES,
              modality: TaxModality.SWING,
              totalSold: dec('25000.00'),
              grossResult: dec('-2000.00'),
              isExempt: false,
              taxDue: dec('0.00'),
              lossCarriedToNextMonth: dec('2000.00'),
            }),
          ]);
        }
        return Promise.resolve([]);
      },
    );

    const report = await service.getAnnualReport(userId, 2026);

    expect(report.stocks.swing.totalSold).toBe('35000.00'); // 10000 + 25000
    expect(report.stocks.swing.totalGrossResult).toBe('-1000.00'); // 1000 - 2000
    expect(report.stocks.swing.totalTaxDue).toBe('0.00');
    // último mês com dado de swing é junho -> prejuízo remanescente = 2000
    expect(report.stocks.swing.lossCarriedRemainingEndOfYear).toBe('2000.00');
    expect(report.months).toHaveLength(12);
  });

  it('CSV do relatório anual gera uma linha por evento tributável (sem contar o header)', async () => {
    taxServiceMock.getMonth.mockImplementation(
      (_userId: string, _year: number, month: number) => {
        if (month === 2) {
          return Promise.resolve([
            assessment({
              assetClass: TaxAssetClass.ACOES,
              modality: TaxModality.SWING,
              totalSold: dec('25000.00'),
              grossResult: dec('1000.00'),
              taxDue: dec('150.00'),
            }),
            assessment({
              assetClass: TaxAssetClass.CRYPTO,
              modality: TaxModality.UNIFIED,
              totalSold: dec('40000.00'),
              grossResult: dec('2000.00'),
              taxDue: dec('300.00'),
            }),
          ]);
        }
        if (month === 9) {
          return Promise.resolve([
            assessment({
              assetClass: TaxAssetClass.ACOES,
              modality: TaxModality.DAY,
              totalSold: dec('5000.00'),
              grossResult: dec('200.00'),
              taxDue: dec('40.00'),
            }),
          ]);
        }
        return Promise.resolve([]);
      },
    );
    fixedIncomeRepo.find.mockImplementation(
      ({
        where,
      }: {
        where: { redemptionDate: { value: [string, string] } };
      }) => {
        // a query usa Between(firstDay, lastDay) do mês — inspeciona via API
        // pública do FindOperator (.value) em vez dos internals privados
        const [firstDay] = where.redemptionDate.value;
        if (firstDay === '2026-03-01') {
          return Promise.resolve([
            redemption({ redemptionDate: '2026-03-15' }),
          ]);
        }
        if (firstDay === '2026-07-01') {
          return Promise.resolve([
            redemption({ redemptionDate: '2026-07-05' }),
            redemption({
              redemptionDate: '2026-07-20',
              paperType: FixedIncomePaperType.LCI,
              irWithheld: dec('0'),
            }),
          ]);
        }
        return Promise.resolve([]);
      },
    );

    const report = await service.getAnnualReport(userId, 2026);
    const csv = buildAnnualTaxReportCsv(report);

    const lines = csv.trim().split('\n');
    const [header, ...dataLines] = lines;

    expect(header).toBe(
      'competencia,classeAtivo,tipoEvento,valorBase,impostoRetidoOuDevido,status',
    );
    // fev: swing + crypto (2) | set: day (1) | mar: 1 resgate | jul: 2 resgates = 6
    expect(dataLines).toHaveLength(6);
  });
  describe('o anual recalcula UMA vez, não doze', () => {
    /**
     * Não é otimização: os doze recálculos concorrentes gravavam as MESMAS
     * linhas de `tax_monthly_assessments` e, com a tabela fria, faziam o
     * Postgres recusar com `23505` — que o filtro de unique devolvia como
     * **409 na primeira chamada do ano**.
     *
     * O recálculo é do USUÁRIO INTEIRO, não do mês: chamá-lo doze vezes
     * nunca acrescentou informação, só corrida e doze replays do ledger.
     *
     * A prova ponta a ponta, contra Postgres real e com a tabela fria,
     * está em `tax-annual-cold.spec.ts`.
     */
    it('chama recalculate uma única vez para o ano inteiro', async () => {
      await service.getAnnualReport(userId, 2026);

      expect(taxServiceMock.recalculate).toHaveBeenCalledTimes(1);
      expect(taxServiceMock.recalculate).toHaveBeenCalledWith(userId);
    });

    it('lê os doze meses sem recalcular de novo', async () => {
      await service.getAnnualReport(userId, 2026);

      expect(taxServiceMock.readMonth).toHaveBeenCalledTimes(12);
    });

    it('o relatório de UM mês continua recalculando', async () => {
      // A rota de mês isolado não tem quem recalcule por ela.
      await service.getMonthlyReport(userId, 2026, 3);

      expect(taxServiceMock.recalculate).toHaveBeenCalledTimes(1);
    });
  });
});
