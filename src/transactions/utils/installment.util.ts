import Decimal from 'decimal.js';

/**
 * Divide um valor total em N parcelas de 2 casas decimais. As primeiras N-1
 * parcelas são arredondadas para baixo; a última absorve o resíduo, garantindo
 * que a soma das parcelas seja sempre exatamente igual ao valor total.
 */
export function splitInstallments(total: Decimal, count: number): Decimal[] {
  if (count <= 1) return [total];

  const base = total.dividedBy(count).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const firstInstallments = new Array<Decimal>(count - 1).fill(base);
  const sumOfFirst = base.times(count - 1);
  const last = total.minus(sumOfFirst);

  return [...firstInstallments, last];
}
