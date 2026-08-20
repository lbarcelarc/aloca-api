/** Ano/mês do mês anterior ao atual (o último mês fiscal presumivelmente fechado). */
export function getPreviousMonth(now: Date): { year: number; month: number } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1; // 1-12
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}
