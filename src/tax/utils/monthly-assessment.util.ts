import Decimal from 'decimal.js';
import { TaxModality } from '../entities/tax-monthly-assessment.entity';
import { SaleEvent } from './sale-extraction.util';
import {
  computeMonthlyTaxSeries,
  MonthlyTaxResult,
  sumDecimal,
} from './monthly-tax-engine.util';

export const SWING_EXEMPTION_THRESHOLD = new Decimal('20000.00');
export const SWING_TAX_RATE = new Decimal('0.15');
export const DAY_TAX_RATE = new Decimal('0.20');

export interface MonthlyAssessmentResult extends MonthlyTaxResult {
  modality: TaxModality;
}

/**
 * Processa uma lista de vendas de ações/BDR (já classificadas por mês e
 * modalidade) e produz a apuração mês a mês. SWING (isenção de R$20 mil,
 * 15%) e DAY (nunca isenta, 20%) rodam como duas séries independentes sobre
 * o mesmo motor genérico — nunca compensam prejuízo entre si.
 */
export function computeMonthlyAssessments(
  sales: SaleEvent[],
): MonthlyAssessmentResult[] {
  const results: MonthlyAssessmentResult[] = [];

  for (const modality of [TaxModality.SWING, TaxModality.DAY]) {
    const buckets = groupIntoBuckets(
      sales.filter((s) => s.modality === modality),
    );
    const rule =
      modality === TaxModality.SWING
        ? {
            exemptionThreshold: SWING_EXEMPTION_THRESHOLD,
            taxRate: SWING_TAX_RATE,
          }
        : { exemptionThreshold: null, taxRate: DAY_TAX_RATE };

    const series = computeMonthlyTaxSeries(buckets, rule);
    results.push(...series.map((r) => ({ ...r, modality })));
  }

  return results;
}

function groupIntoBuckets(sales: SaleEvent[]) {
  const byMonth = new Map<string, SaleEvent[]>();
  for (const sale of sales) {
    if (!byMonth.has(sale.referenceMonth)) byMonth.set(sale.referenceMonth, []);
    byMonth.get(sale.referenceMonth)!.push(sale);
  }
  return [...byMonth.entries()].map(([referenceMonth, group]) => ({
    referenceMonth,
    totalSold: sumDecimal(group.map((s) => s.valorVenda)),
    grossResult: sumDecimal(group.map((s) => s.ganho)),
  }));
}
