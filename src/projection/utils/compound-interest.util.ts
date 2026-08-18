import Decimal from 'decimal.js';

export interface ProjectionMonthPoint {
  month: number;
  totalPatrimony: Decimal;
  contributedAccumulated: Decimal;
  yieldAccumulated: Decimal;
}

export interface CompoundInterestResult {
  effectiveMonthlyRate: Decimal;
  series: ProjectionMonthPoint[];
}

/**
 * Projeta o patrimônio mês a mês por juros compostos: a taxa anual é
 * convertida pra taxa mensal efetiva ((1+r)^(1/12)-1), e o aporte mensal é
 * somado ao FINAL de cada mês (convenção comum e mais simples de explicar).
 */
export function projectCompoundInterest(
  initialPatrimony: Decimal,
  monthlyContribution: Decimal,
  annualReturnRate: Decimal,
  months: number,
): CompoundInterestResult {
  const effectiveMonthlyRate = new Decimal(1)
    .plus(annualReturnRate.dividedBy(100))
    .pow(new Decimal(1).dividedBy(12))
    .minus(1);

  const series: ProjectionMonthPoint[] = [];
  let balance = initialPatrimony;
  let contributed = new Decimal(0);

  for (let month = 1; month <= months; month++) {
    balance = balance
      .times(new Decimal(1).plus(effectiveMonthlyRate))
      .plus(monthlyContribution);
    contributed = contributed.plus(monthlyContribution);
    const yieldAccumulated = balance.minus(initialPatrimony).minus(contributed);

    series.push({
      month,
      totalPatrimony: balance,
      contributedAccumulated: contributed,
      yieldAccumulated,
    });
  }

  return { effectiveMonthlyRate, series };
}
