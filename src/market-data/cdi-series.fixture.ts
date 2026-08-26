import Decimal from 'decimal.js';
import { DailyRate } from './market-data.types';

/**
 * Série de CDI FIXA para os testes.
 *
 * NENHUM teste unitário deste projeto faz HTTP, e aqui a regra é mais
 * apertada do que em qualquer outro módulo: teste que busca a série de
 * verdade falharia por rede fora do ar, mudaria de resultado a cada dia
 * novo publicado e não provaria nada sobre o cálculo. Um produtório
 * precisa de entrada determinística para que a falha signifique alguma
 * coisa.
 *
 * Os valores são da ordem de grandeza real do CDI (0,05% ao dia útil ≈
 * 13,5% a.a. em 252 dias) e VARIAM dia a dia de propósito: taxa constante
 * esconderia erro de ordenação, porque um produtório de fatores iguais dá
 * o mesmo resultado em qualquer ordem.
 */
export function cdiFixture(
  startDate: string,
  businessDays: number,
): DailyRate[] {
  const rates: DailyRate[] = [];
  let cursor = new Date(`${startDate}T00:00:00Z`);

  for (let i = 0; rates.length < businessDays; i += 1) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      // Oscilação determinística em torno de 0,0505% ao dia.
      const drift = ((rates.length * 7) % 11) - 5;
      rates.push({
        referenceDate: cursor.toISOString().slice(0, 10),
        dailyRate: new Decimal(50_500 + drift * 120).dividedBy(1_000_000),
      });
    }
    cursor = new Date(cursor.getTime() + 86_400_000);
  }

  return rates;
}
