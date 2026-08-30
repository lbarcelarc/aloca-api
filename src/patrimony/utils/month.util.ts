/**
 * O mês de referência é o primeiro dia; o CORTE é o último.
 *
 * A distinção é o centro do desenho do snapshot: o valor gravado é o
 * patrimônio no fim do mês, não o estado no instante em que o disparo
 * rodou. Sem isso, executar o job no dia 5 gravaria o mês anterior com as
 * operações dos dias 1 a 5 dentro dele.
 */
export function firstDayOf(month: string): string {
  return `${month.slice(0, 7)}-01`;
}

export function lastDayOf(month: string): string {
  const [year, m] = month.slice(0, 7).split('-').map(Number);
  // Dia 0 do mês seguinte é o último do mês pedido — e Date resolve
  // fevereiro e ano bissexto sem tabela de dias.
  const last = new Date(Date.UTC(year, m, 0));
  return last.toISOString().slice(0, 10);
}

/** Mês fechado anterior ao de `reference` (default: hoje). */
export function previousMonthOf(reference: Date): string {
  const year = reference.getUTCFullYear();
  const month = reference.getUTCMonth(); // 0-based: já é o mês anterior 1-based
  const previous = new Date(Date.UTC(year, month - 1, 1));
  return previous.toISOString().slice(0, 10);
}

export function isClosedMonth(month: string, reference: Date): boolean {
  return firstDayOf(month) <= previousMonthOf(reference);
}

/** Todos os meses de `from` até `to`, inclusive, como primeiro dia. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let cursor = firstDayOf(from);
  const limit = firstDayOf(to);

  while (cursor <= limit) {
    months.push(cursor);
    const [year, m] = cursor.split('-').map(Number);
    cursor = new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 10);
  }
  return months;
}

/**
 * O mês imediatamente anterior a um mês de referência (`YYYY-MM-01`).
 *
 * Existe porque a decomposição do ganho exige ADJACÊNCIA: comparar julho com
 * maio não é o ganho de junho nem o de julho, e o `Date` do JS resolve a
 * virada de ano sem tabela de meses.
 */
export function previousMonthTo(month: string): string {
  const reference = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  reference.setUTCMonth(reference.getUTCMonth() - 1);
  return reference.toISOString().slice(0, 10);
}
