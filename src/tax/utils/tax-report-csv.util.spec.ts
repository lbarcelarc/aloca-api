import { buildAnnualTaxReportCsv } from './tax-report-csv.util';
import { AnnualTaxReport, MonthlyTaxReport } from '../tax-report.types';
import { FixedIncomePaperType } from '../../fixed-income/entities/fixed-income-application.entity';

function emptyMonth(month: number): MonthlyTaxReport {
  return {
    year: 2026,
    month,
    referenceMonth: `2026-${String(month).padStart(2, '0')}-01`,
    stocks: { swing: null, day: null },
    crypto: null,
    fixedIncome: { redemptions: [] },
    totalTaxDueViaDarf: '0.00',
    totalIrWithheldAtSource: '0.00',
    totalIofWithheld: '0.00',
    darfDueDate: '2026-05-31',
  };
}

function annualReport(months: MonthlyTaxReport[]): AnnualTaxReport {
  return {
    year: 2026,
    stocks: {
      swing: {
        totalSold: '0.00',
        totalGrossResult: '0.00',
        totalTaxDue: '0.00',
        lossCarriedRemainingEndOfYear: '0.00',
      },
      day: {
        totalSold: '0.00',
        totalGrossResult: '0.00',
        totalTaxDue: '0.00',
        lossCarriedRemainingEndOfYear: '0.00',
      },
    },
    crypto: {
      totalSold: '0.00',
      totalGrossResult: '0.00',
      totalTaxDue: '0.00',
      lossCarriedRemainingEndOfYear: '0.00',
    },
    fixedIncome: {
      redemptionCount: 0,
      totalPrincipalRedeemed: '0.00',
      totalGrossYield: '0.00',
      totalIofWithheld: '0.00',
      totalIrWithheld: '0.00',
      totalNetReceived: '0.00',
    },
    totalTaxDueViaDarf: '0.00',
    totalIrWithheldAtSource: '0.00',
    months,
  };
}

describe('buildAnnualTaxReportCsv', () => {
  it('gera só o header quando não há nenhum evento no ano', () => {
    const months = Array.from({ length: 12 }, (_, i) => emptyMonth(i + 1));
    const csv = buildAnnualTaxReportCsv(annualReport(months));

    expect(csv).toBe(
      'competencia,classeAtivo,tipoEvento,valorBase,impostoRetidoOuDevido,status',
    );
  });

  it('gera uma linha por modalidade de ações/cripto com movimento', () => {
    const months = Array.from({ length: 12 }, (_, i) => emptyMonth(i + 1));
    months[2] = {
      ...emptyMonth(3),
      stocks: {
        swing: {
          totalSold: '25000.00',
          grossResult: '3000.00',
          isExempt: false,
          lossCarriedForward: '0.00',
          taxableGain: '3000.00',
          taxDue: '450.00',
          lossCarriedToNextMonth: '0.00',
        },
        day: null,
      },
      crypto: {
        totalSold: '10000.00',
        grossResult: '1000.00',
        isExempt: true,
        lossCarriedForward: '0.00',
        taxableGain: '0.00',
        taxDue: '0.00',
        lossCarriedToNextMonth: '0.00',
      },
    };

    const csv = buildAnnualTaxReportCsv(annualReport(months));
    const lines = csv.trim().split('\n');

    expect(lines).toHaveLength(3); // header + swing + crypto
    expect(lines[1]).toBe('2026-03-01,ACOES,SWING,25000.00,450.00,TRIBUTADO');
    expect(lines[2]).toBe('2026-03-01,CRYPTO,UNIFIED,10000.00,0.00,ISENTO');
  });

  it('gera uma linha por resgate de renda fixa, com status derivado do IR retido', () => {
    const months = Array.from({ length: 12 }, (_, i) => emptyMonth(i + 1));
    months[4] = {
      ...emptyMonth(5),
      fixedIncome: {
        redemptions: [
          {
            applicationId: 'app-1',
            paperType: FixedIncomePaperType.CDB,
            custodianId: 'custodian-1',
            principal: '10000.00',
            applicationDate: '2025-01-01',
            redemptionDate: '2026-05-10',
            grossYield: '500.00',
            iofWithheld: '0.00',
            irWithheld: '75.00',
            netRedemptionValue: '10425.00',
          },
          {
            applicationId: 'app-2',
            paperType: FixedIncomePaperType.LCI,
            custodianId: 'custodian-1',
            principal: '5000.00',
            applicationDate: '2025-01-01',
            redemptionDate: '2026-05-12',
            grossYield: '300.00',
            iofWithheld: '0.00',
            irWithheld: '0.00',
            netRedemptionValue: '5300.00',
          },
        ],
      },
    };

    const csv = buildAnnualTaxReportCsv(annualReport(months));
    const lines = csv.trim().split('\n');

    expect(lines).toHaveLength(3); // header + CDB + LCI
    expect(lines[1]).toBe(
      '2026-05-10,RENDA_FIXA,RESGATE_CDB,500.00,75.00,RETIDO_NA_FONTE',
    );
    expect(lines[2]).toBe(
      '2026-05-12,RENDA_FIXA,RESGATE_LCI,300.00,0.00,ISENTO',
    );
  });

  it('não inclui IOF em nenhuma coluna — só valorBase (rendimento bruto) e impostoRetidoOuDevido (IR)', () => {
    const months = Array.from({ length: 12 }, (_, i) => emptyMonth(i + 1));
    months[0] = {
      ...emptyMonth(1),
      fixedIncome: {
        redemptions: [
          {
            applicationId: 'app-1',
            paperType: FixedIncomePaperType.CDB,
            custodianId: 'custodian-1',
            principal: '10000.00',
            applicationDate: '2025-12-20',
            redemptionDate: '2026-01-05',
            grossYield: '100.00',
            iofWithheld: '66.00', // resgate precoce, IOF alto
            irWithheld: '7.56',
            netRedemptionValue: '10026.44',
          },
        ],
      },
    };

    const csv = buildAnnualTaxReportCsv(annualReport(months));
    expect(csv).not.toContain('66.00');
    expect(csv).toContain('7.56');
  });
});
