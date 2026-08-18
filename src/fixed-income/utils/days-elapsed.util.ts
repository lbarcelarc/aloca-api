/** Dias corridos entre duas datas (YYYY-MM-DD), calculado em UTC para não sofrer com DST/fuso. */
export function daysElapsed(fromDate: string, toDate: string): number {
  const from = Date.UTC(...parseDate(fromDate));
  const to = Date.UTC(...parseDate(toDate));
  return Math.round((to - from) / 86_400_000);
}

function parseDate(dateStr: string): [number, number, number] {
  const [year, month, day] = dateStr.split('-').map(Number);
  return [year, month - 1, day];
}
