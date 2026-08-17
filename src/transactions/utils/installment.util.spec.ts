import Decimal from 'decimal.js';
import { splitInstallments } from './installment.util';

describe('splitInstallments', () => {
  it('retorna o próprio valor quando há apenas 1 parcela', () => {
    const result = splitInstallments(new Decimal('150.00'), 1);
    expect(result).toHaveLength(1);
    expect(result[0].toFixed(2)).toBe('150.00');
  });

  it('divide igualmente quando o valor é exatamente divisível', () => {
    const result = splitInstallments(new Decimal('300.00'), 3);
    expect(result.map((d) => d.toFixed(2))).toEqual([
      '100.00',
      '100.00',
      '100.00',
    ]);
  });

  it('a última parcela absorve o resíduo de arredondamento (100/3)', () => {
    const result = splitInstallments(new Decimal('100.00'), 3);
    expect(result.map((d) => d.toFixed(2))).toEqual([
      '33.33',
      '33.33',
      '33.34',
    ]);
  });

  it('a soma das parcelas é sempre igual ao valor total', () => {
    const cases: [string, number][] = [
      ['1000.00', 7],
      ['999.99', 4],
      ['0.10', 3],
      ['123456.78', 12],
    ];

    for (const [total, count] of cases) {
      const result = splitInstallments(new Decimal(total), count);
      const sum = result.reduce((acc, v) => acc.plus(v), new Decimal(0));
      expect(sum.toFixed(2)).toBe(new Decimal(total).toFixed(2));
      expect(result).toHaveLength(count);
    }
  });

  it('nunca produz parcela negativa mesmo em valores pequenos com muitas parcelas', () => {
    const result = splitInstallments(new Decimal('0.05'), 6);
    for (const installment of result) {
      expect(installment.greaterThanOrEqualTo(0)).toBe(true);
    }
    const sum = result.reduce((acc, v) => acc.plus(v), new Decimal(0));
    expect(sum.toFixed(2)).toBe('0.05');
  });
});
