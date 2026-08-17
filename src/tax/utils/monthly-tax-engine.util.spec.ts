import Decimal from 'decimal.js';
import { computeMonthlyTaxSeries } from './monthly-tax-engine.util';

const dec = (v: string) => new Decimal(v);

const bucket = (month: string, totalSold: string, grossResult: string) => ({
  referenceMonth: month,
  totalSold: dec(totalSold),
  grossResult: dec(grossResult),
});

describe('computeMonthlyTaxSeries', () => {
  it('aplica isenção quando totalSold <= threshold', () => {
    const [result] = computeMonthlyTaxSeries(
      [bucket('2026-01-01', '15000.00', '3000.00')],
      { exemptionThreshold: dec('20000.00'), taxRate: dec('0.15') },
    );
    expect(result.isExempt).toBe(true);
    expect(result.taxDue.toFixed(2)).toBe('0.00');
  });

  it('tributa o mês inteiro quando totalSold excede o threshold', () => {
    const [result] = computeMonthlyTaxSeries(
      [bucket('2026-01-01', '25000.00', '4000.00')],
      { exemptionThreshold: dec('20000.00'), taxRate: dec('0.15') },
    );
    expect(result.isExempt).toBe(false);
    expect(result.taxDue.toFixed(2)).toBe('600.00');
  });

  it('threshold null nunca isenta, mesmo com vendas baixas', () => {
    const [result] = computeMonthlyTaxSeries(
      [bucket('2026-01-01', '10.00', '5.00')],
      { exemptionThreshold: null, taxRate: dec('0.20') },
    );
    expect(result.isExempt).toBe(false);
    expect(result.taxDue.toFixed(2)).toBe('1.00');
  });

  it('processa buckets fora de ordem cronológica corretamente', () => {
    const results = computeMonthlyTaxSeries(
      [
        bucket('2026-02-01', '25000.00', '2000.00'),
        bucket('2026-01-01', '25000.00', '-2000.00'),
      ],
      { exemptionThreshold: dec('20000.00'), taxRate: dec('0.15') },
    );
    expect(results[0].referenceMonth).toBe('2026-01-01');
    expect(results[1].referenceMonth).toBe('2026-02-01');
    expect(results[1].taxDue.toFixed(2)).toBe('0.00'); // prejuízo de jan compensa integralmente
  });

  it('cada chamada mantém saldo de prejuízo isolado (chamadas diferentes nunca se misturam)', () => {
    const ruleA = { exemptionThreshold: dec('20000.00'), taxRate: dec('0.15') };
    const seriesA = computeMonthlyTaxSeries(
      [bucket('2026-01-01', '25000.00', '-1000.00')],
      ruleA,
    );
    const seriesB = computeMonthlyTaxSeries(
      [bucket('2026-01-01', '25000.00', '500.00')],
      ruleA,
    );

    expect(seriesA[0].lossCarriedToNextMonth.toFixed(2)).toBe('1000.00');
    // seriesB não "vê" o prejuízo gerado em seriesA — chamada independente
    expect(seriesB[0].lossCarriedForward.toFixed(2)).toBe('0.00');
    expect(seriesB[0].taxDue.toFixed(2)).toBe('75.00'); // 500 * 0.15, sem compensação
  });

  it('lista vazia retorna resultado vazio', () => {
    expect(
      computeMonthlyTaxSeries([], {
        exemptionThreshold: dec('20000'),
        taxRate: dec('0.15'),
      }),
    ).toEqual([]);
  });
});
