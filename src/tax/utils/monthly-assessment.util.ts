import Decimal from 'decimal.js';
import { TaxModality } from '../entities/tax-monthly-assessment.entity';
import { SaleEvent } from './sale-extraction.util';

export const SWING_EXEMPTION_THRESHOLD = new Decimal('20000.00');
export const SWING_TAX_RATE = new Decimal('0.15');
export const DAY_TAX_RATE = new Decimal('0.20');

export interface MonthlyAssessmentResult {
  referenceMonth: string;
  modality: TaxModality;
  totalSold: Decimal;
  grossResult: Decimal;
  isExempt: boolean;
  lossCarriedForward: Decimal;
  taxableGain: Decimal;
  taxDue: Decimal;
  lossCarriedToNextMonth: Decimal;
}

/**
 * Processa uma lista de vendas (já classificadas por mês e modalidade) e
 * produz a apuração mês a mês, em ordem cronológica, com compensação de
 * prejuízo acumulado. SWING e DAY têm saldos de prejuízo completamente
 * independentes — nunca se misturam.
 */
export function computeMonthlyAssessments(
  sales: SaleEvent[],
): MonthlyAssessmentResult[] {
  const results: MonthlyAssessmentResult[] = [];

  for (const modality of [TaxModality.SWING, TaxModality.DAY]) {
    const byMonth = groupByMonth(sales.filter((s) => s.modality === modality));
    const months = [...byMonth.keys()].sort();

    let lossCarried = new Decimal(0);

    for (const month of months) {
      const group = byMonth.get(month)!;
      const totalSold = sum(group.map((s) => s.valorVenda));
      const grossResult = sum(group.map((s) => s.ganho));
      const lossCarriedForward = lossCarried;

      const isExempt =
        modality === TaxModality.SWING &&
        totalSold.lessThanOrEqualTo(SWING_EXEMPTION_THRESHOLD);

      let taxableGain: Decimal;
      let taxDue: Decimal;
      let lossCarriedToNextMonth: Decimal;

      if (isExempt) {
        // isenção perdoa o IMPOSTO sobre o ganho; um prejuízo no mês continua
        // real e deve ser acumulado mesmo estando isento
        taxableGain = new Decimal(0);
        taxDue = new Decimal(0);
        lossCarriedToNextMonth = lossCarriedForward.plus(
          Decimal.max(0, grossResult.negated()),
        );
      } else if (grossResult.lessThanOrEqualTo(0)) {
        taxableGain = new Decimal(0);
        taxDue = new Decimal(0);
        lossCarriedToNextMonth = lossCarriedForward.plus(grossResult.negated());
      } else {
        const lossConsumed = Decimal.min(lossCarriedForward, grossResult);
        taxableGain = grossResult.minus(lossConsumed);
        const rate =
          modality === TaxModality.DAY ? DAY_TAX_RATE : SWING_TAX_RATE;
        taxDue = taxableGain.times(rate);
        lossCarriedToNextMonth = lossCarriedForward.minus(lossConsumed);
      }

      results.push({
        referenceMonth: month,
        modality,
        totalSold,
        grossResult,
        isExempt,
        lossCarriedForward,
        taxableGain,
        taxDue,
        lossCarriedToNextMonth,
      });

      lossCarried = lossCarriedToNextMonth;
    }
  }

  return results;
}

function groupByMonth(sales: SaleEvent[]): Map<string, SaleEvent[]> {
  const map = new Map<string, SaleEvent[]>();
  for (const sale of sales) {
    if (!map.has(sale.referenceMonth)) map.set(sale.referenceMonth, []);
    map.get(sale.referenceMonth)!.push(sale);
  }
  return map;
}

function sum(values: Decimal[]): Decimal {
  return values.reduce((acc, v) => acc.plus(v), new Decimal(0));
}
