import Decimal from 'decimal.js';
import { CryptoSaleEvent } from './crypto-sale-extraction.util';
import {
  computeMonthlyTaxSeries,
  MonthlyTaxResult,
  sumDecimal,
} from './monthly-tax-engine.util';

export const CRYPTO_EXEMPTION_THRESHOLD = new Decimal('35000.00');
export const CRYPTO_TAX_RATE = new Decimal('0.15');

/**
 * Processa uma lista de vendas de cripto e produz a apuração mês a mês:
 * isenção de R$35 mil/mês, 15% sobre o ganho quando não isento, sem split
 * de modalidade — uma única série, com seu próprio saldo de prejuízo,
 * isolado do de ações por construção (chamada de função independente).
 */
export function computeCryptoMonthlyAssessments(
  sales: CryptoSaleEvent[],
): MonthlyTaxResult[] {
  const buckets = groupIntoBuckets(sales);
  return computeMonthlyTaxSeries(buckets, {
    exemptionThreshold: CRYPTO_EXEMPTION_THRESHOLD,
    taxRate: CRYPTO_TAX_RATE,
  });
}

function groupIntoBuckets(sales: CryptoSaleEvent[]) {
  const byMonth = new Map<string, CryptoSaleEvent[]>();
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
