import Decimal from 'decimal.js';
import { projectCompoundInterest } from './compound-interest.util';

const dec = (v: string) => new Decimal(v);

describe('projectCompoundInterest', () => {
  it('taxa 0%: patrimônio cresce só pela soma dos aportes, sem rendimento', () => {
    const result = projectCompoundInterest(
      dec('1000.00'),
      dec('100.00'),
      dec('0'),
      12,
    );

    expect(result.effectiveMonthlyRate.toFixed(6)).toBe('0.000000');

    const month1 = result.series[0];
    expect(month1.totalPatrimony.toFixed(2)).toBe('1100.00');
    expect(month1.contributedAccumulated.toFixed(2)).toBe('100.00');
    expect(month1.yieldAccumulated.toFixed(2)).toBe('0.00');

    const month12 = result.series[11];
    expect(month12.totalPatrimony.toFixed(2)).toBe('2200.00'); // 1000 + 12*100
    expect(month12.contributedAccumulated.toFixed(2)).toBe('1200.00');
    expect(month12.yieldAccumulated.toFixed(2)).toBe('0.00');
  });

  it('12% a.a., sem aporte, 12 meses: patrimônio final = principal * 1.12 (conferível à mão)', () => {
    const result = projectCompoundInterest(
      dec('1000.00'),
      dec('0'),
      dec('12'),
      12,
    );

    const final = result.series[11];
    // (1 + taxaMensalEfetiva)^12 == 1.12 por construção -> 1000 * 1.12 = 1120.00
    expect(final.totalPatrimony.toFixed(2)).toBe('1120.00');
    expect(final.contributedAccumulated.toFixed(2)).toBe('0.00');
    expect(final.yieldAccumulated.toFixed(2)).toBe('120.00');
  });

  it('taxa mensal efetiva é derivada corretamente de uma taxa anual', () => {
    const result = projectCompoundInterest(
      dec('1000.00'),
      dec('0'),
      dec('12'),
      1,
    );
    // (1.12)^(1/12) - 1
    const expected = dec('1.12').pow(dec('1').dividedBy(12)).minus(1);
    expect(result.effectiveMonthlyRate.toFixed(8)).toBe(expected.toFixed(8));
  });

  it('série tem exatamente `months` pontos, em ordem cronológica', () => {
    const result = projectCompoundInterest(
      dec('500.00'),
      dec('50.00'),
      dec('8'),
      24,
    );
    expect(result.series).toHaveLength(24);
    expect(result.series.map((p) => p.month)).toEqual(
      Array.from({ length: 24 }, (_, i) => i + 1),
    );
  });

  it('rendimento acumulado é sempre patrimônio menos principal menos contribuído', () => {
    const initial = dec('2000.00');
    const result = projectCompoundInterest(
      initial,
      dec('300.00'),
      dec('7.5'),
      36,
    );
    for (const point of result.series) {
      const expectedYield = point.totalPatrimony
        .minus(initial)
        .minus(point.contributedAccumulated);
      expect(point.yieldAccumulated.toFixed(2)).toBe(expectedYield.toFixed(2));
    }
  });
});
