import { addMonths } from '../../transactions/utils/date.util';

/**
 * Data-limite de pagamento do DARF: último dia útil do mês seguinte à
 * competência. Considera apenas fins de semana nesta versão — não considera
 * feriados nacionais (móveis como Carnaval/Corpus Christi exigiriam cálculo
 * de Páscoa + lista de feriados fixos, fora de escopo por ora).
 *
 * TODO(fase futura): incorporar calendário de feriados nacionais para
 * precisão total do dia útil.
 */
export function calculateDarfDueDate(referenceMonth: string): string {
  const firstDayOfNextMonth = addMonths(referenceMonth, 1);
  const [year, month] = firstDayOfNextMonth.split('-').map(Number);

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let day = lastDay;

  while (isWeekend(year, month, day)) {
    day -= 1;
  }

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isWeekend(year: number, month: number, day: number): boolean {
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}
