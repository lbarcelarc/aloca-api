import Decimal from 'decimal.js';

export interface MonthlySaleBucket {
  referenceMonth: string;
  totalSold: Decimal;
  grossResult: Decimal;
}

export interface TaxRuleConfig {
  /** null = nunca isenta (ex: day trade em ações). */
  exemptionThreshold: Decimal | null;
  taxRate: Decimal;
}

export interface MonthlyTaxResult {
  referenceMonth: string;
  totalSold: Decimal;
  grossResult: Decimal;
  isExempt: boolean;
  lossCarriedForward: Decimal;
  taxableGain: Decimal;
  taxDue: Decimal;
  lossCarriedToNextMonth: Decimal;
}

/**
 * Motor genérico de apuração mês a mês com compensação de prejuízo acumulado.
 * Não sabe nada sobre classe de ativo ou modalidade — só recebe um valor de
 * isenção (ou null, se nunca isenta) e uma alíquota, e processa os buckets
 * em ordem cronológica. Cada chamada mantém seu próprio saldo de prejuízo,
 * isolado de qualquer outra chamada — é assim que classes/modalidades
 * diferentes nunca compensam prejuízo entre si: são chamadas independentes.
 */
export function computeMonthlyTaxSeries(
  buckets: MonthlySaleBucket[],
  rule: TaxRuleConfig,
): MonthlyTaxResult[] {
  const sorted = [...buckets].sort((a, b) =>
    a.referenceMonth < b.referenceMonth ? -1 : 1,
  );

  const results: MonthlyTaxResult[] = [];
  let lossCarried = new Decimal(0);

  for (const bucket of sorted) {
    const lossCarriedForward = lossCarried;
    const isExempt =
      rule.exemptionThreshold !== null &&
      bucket.totalSold.lessThanOrEqualTo(rule.exemptionThreshold);

    let taxableGain: Decimal;
    let taxDue: Decimal;
    let lossCarriedToNextMonth: Decimal;

    if (isExempt) {
      // isenção perdoa o IMPOSTO sobre o ganho; um prejuízo no mês continua
      // real e deve ser acumulado mesmo estando isento
      taxableGain = new Decimal(0);
      taxDue = new Decimal(0);
      lossCarriedToNextMonth = lossCarriedForward.plus(
        Decimal.max(0, bucket.grossResult.negated()),
      );
    } else if (bucket.grossResult.lessThanOrEqualTo(0)) {
      taxableGain = new Decimal(0);
      taxDue = new Decimal(0);
      lossCarriedToNextMonth = lossCarriedForward.plus(
        bucket.grossResult.negated(),
      );
    } else {
      const lossConsumed = Decimal.min(lossCarriedForward, bucket.grossResult);
      taxableGain = bucket.grossResult.minus(lossConsumed);
      taxDue = taxableGain.times(rule.taxRate);
      lossCarriedToNextMonth = lossCarriedForward.minus(lossConsumed);
    }

    results.push({
      referenceMonth: bucket.referenceMonth,
      totalSold: bucket.totalSold,
      grossResult: bucket.grossResult,
      isExempt,
      lossCarriedForward,
      taxableGain,
      taxDue,
      lossCarriedToNextMonth,
    });

    lossCarried = lossCarriedToNextMonth;
  }

  return results;
}

export function sumDecimal(values: Decimal[]): Decimal {
  return values.reduce((acc, v) => acc.plus(v), new Decimal(0));
}
