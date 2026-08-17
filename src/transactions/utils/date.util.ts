/**
 * Soma meses a uma data (YYYY-MM-DD) em UTC, sem depender do fuso do processo.
 * Clampa o dia ao último dia do mês de destino (ex: 31/jan + 1 mês = 28 ou 29/fev).
 */
export function addMonths(dateStr: string, months: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const targetMonthIndex = month - 1 + months;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(year, targetMonthIndex + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  const date = new Date(Date.UTC(year, targetMonthIndex, clampedDay));
  return date.toISOString().slice(0, 10);
}

/** Normaliza uma data (YYYY-MM-DD) para o dia 1 do mesmo mês. */
export function normalizeToFirstOfMonth(dateStr: string): string {
  const [year, month] = dateStr.split('-').map(Number);
  return `${year}-${String(month).padStart(2, '0')}-01`;
}
