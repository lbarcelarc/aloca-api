import Decimal from 'decimal.js';
import { computeMonthlyAssessments } from './monthly-assessment.util';
import { TaxModality } from '../entities/tax-monthly-assessment.entity';
import { SaleEvent } from './sale-extraction.util';

const dec = (v: string) => new Decimal(v);

const sale = (
  month: string,
  modality: TaxModality,
  valorVenda: string,
  ganho: string,
): SaleEvent => ({
  referenceMonth: month,
  modality,
  valorVenda: dec(valorVenda),
  ganho: dec(ganho),
});

describe('computeMonthlyAssessments', () => {
  it('swing trade abaixo de R$20 mil: isento, imposto zero', () => {
    const [result] = computeMonthlyAssessments([
      sale('2026-01-01', TaxModality.SWING, '15000.00', '3000.00'),
    ]);

    expect(result.totalSold.toFixed(2)).toBe('15000.00');
    expect(result.isExempt).toBe(true);
    expect(result.taxableGain.toFixed(2)).toBe('0.00');
    expect(result.taxDue.toFixed(2)).toBe('0.00');
    expect(result.lossCarriedToNextMonth.toFixed(2)).toBe('0.00');
  });

  it('swing trade acima de R$20 mil: tributa 15% sobre o ganho total do mês', () => {
    const [result] = computeMonthlyAssessments([
      sale('2026-01-01', TaxModality.SWING, '25000.00', '4000.00'),
    ]);

    expect(result.isExempt).toBe(false);
    expect(result.taxableGain.toFixed(2)).toBe('4000.00');
    expect(result.taxDue.toFixed(2)).toBe('600.00'); // 4000 * 0.15
  });

  it('day trade e swing trade no mesmo mês são apurados em saldos separados', () => {
    const results = computeMonthlyAssessments([
      sale('2026-01-01', TaxModality.SWING, '10000.00', '1000.00'),
      sale('2026-01-01', TaxModality.DAY, '5000.00', '500.00'),
    ]);

    const swing = results.find((r) => r.modality === TaxModality.SWING)!;
    const day = results.find((r) => r.modality === TaxModality.DAY)!;

    // swing isento (10k <= 20k)
    expect(swing.isExempt).toBe(true);
    expect(swing.taxDue.toFixed(2)).toBe('0.00');

    // day trade nunca isenta, sempre 20%
    expect(day.isExempt).toBe(false);
    expect(day.taxableGain.toFixed(2)).toBe('500.00');
    expect(day.taxDue.toFixed(2)).toBe('100.00'); // 500 * 0.20
  });

  it('prejuízo de um mês compensa integralmente o ganho do mês seguinte', () => {
    const results = computeMonthlyAssessments([
      sale('2026-01-01', TaxModality.SWING, '25000.00', '-2000.00'), // prejuízo, não isento (>20k)
      sale('2026-02-01', TaxModality.SWING, '25000.00', '3000.00'),
    ]);

    const jan = results[0];
    const fev = results[1];

    expect(jan.taxDue.toFixed(2)).toBe('0.00');
    expect(jan.lossCarriedToNextMonth.toFixed(2)).toBe('2000.00');

    expect(fev.lossCarriedForward.toFixed(2)).toBe('2000.00');
    expect(fev.taxableGain.toFixed(2)).toBe('1000.00'); // 3000 - 2000
    expect(fev.taxDue.toFixed(2)).toBe('150.00'); // 1000 * 0.15
    expect(fev.lossCarriedToNextMonth.toFixed(2)).toBe('0.00');
  });

  it('prejuízo compensa apenas parcialmente: sobra prejuízo para o mês seguinte-seguinte', () => {
    const results = computeMonthlyAssessments([
      sale('2026-01-01', TaxModality.SWING, '25000.00', '-5000.00'),
      sale('2026-02-01', TaxModality.SWING, '25000.00', '2000.00'),
      sale('2026-03-01', TaxModality.SWING, '25000.00', '4000.00'),
    ]);

    const [jan, fev, mar] = results;

    expect(jan.lossCarriedToNextMonth.toFixed(2)).toBe('5000.00');

    // fevereiro: ganho de 2000, só consome 2000 do prejuízo de 5000
    expect(fev.lossCarriedForward.toFixed(2)).toBe('5000.00');
    expect(fev.taxableGain.toFixed(2)).toBe('0.00');
    expect(fev.taxDue.toFixed(2)).toBe('0.00');
    expect(fev.lossCarriedToNextMonth.toFixed(2)).toBe('3000.00'); // 5000 - 2000

    // março: prejuízo remanescente de 3000 compensa parte do ganho de 4000
    expect(mar.lossCarriedForward.toFixed(2)).toBe('3000.00');
    expect(mar.taxableGain.toFixed(2)).toBe('1000.00'); // 4000 - 3000
    expect(mar.taxDue.toFixed(2)).toBe('150.00'); // 1000 * 0.15
    expect(mar.lossCarriedToNextMonth.toFixed(2)).toBe('0.00');
  });

  it('isenção não consome prejuízo acumulado (ganho isento não abate saldo)', () => {
    const results = computeMonthlyAssessments([
      sale('2026-01-01', TaxModality.SWING, '25000.00', '-1000.00'), // prejuízo, não isento
      sale('2026-02-01', TaxModality.SWING, '10000.00', '500.00'), // ganho, mas isento (<=20k)
      sale('2026-03-01', TaxModality.SWING, '25000.00', '1000.00'), // ganho, não isento
    ]);

    const [jan, fev, mar] = results;

    expect(jan.lossCarriedToNextMonth.toFixed(2)).toBe('1000.00');

    // fevereiro isento: não tributa o ganho, mas também não consome o prejuízo
    expect(fev.isExempt).toBe(true);
    expect(fev.taxDue.toFixed(2)).toBe('0.00');
    expect(fev.lossCarriedToNextMonth.toFixed(2)).toBe('1000.00'); // inalterado

    // março: prejuízo de janeiro ainda integral, compensa o ganho de março
    expect(mar.lossCarriedForward.toFixed(2)).toBe('1000.00');
    expect(mar.taxableGain.toFixed(2)).toBe('0.00'); // 1000 - 1000
    expect(mar.taxDue.toFixed(2)).toBe('0.00');
    expect(mar.lossCarriedToNextMonth.toFixed(2)).toBe('0.00');
  });

  it('day trade nunca é isento mesmo com vendas baixas', () => {
    const [result] = computeMonthlyAssessments([
      sale('2026-01-01', TaxModality.DAY, '1000.00', '200.00'),
    ]);

    expect(result.isExempt).toBe(false);
    expect(result.taxableGain.toFixed(2)).toBe('200.00');
    expect(result.taxDue.toFixed(2)).toBe('40.00'); // 200 * 0.20
  });

  it('lista vazia retorna resultado vazio', () => {
    expect(computeMonthlyAssessments([])).toEqual([]);
  });
});
