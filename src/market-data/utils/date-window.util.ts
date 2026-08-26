/**
 * Aritmética de data em string `YYYY-MM-DD`, sempre em UTC — mesma escolha
 * de `fixed-income/utils/days-elapsed.util.ts`: com fuso local, um dia
 * somado em horário de verão pode voltar no mesmo dia.
 */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/** Sábado ou domingo. Não sabe de feriado — ver `weekendOnlyGap`. */
export function isWeekend(date: string): boolean {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 || weekday === 6;
}

/**
 * O vão entre `coveredThrough` (exclusivo) e `through` (inclusivo) é só
 * fim de semana?
 *
 * Serve para decidir se a cobertura está COMPLETA quando a última linha
 * publicada é de sexta e o período vai até domingo: não falta nada, sábado
 * e domingo não têm CDI.
 *
 * AMBIGUIDADE ASSUMIDA, e ela é do lado conservador: FERIADO BANCÁRIO
 * parece buraco. Segunda de carnaval sem publicação faz a cobertura sair
 * como incompleta até a taxa de terça sair. O erro é recusar o que estava
 * certo, nunca aceitar o que estava errado — e o único conserto seria uma
 * tabela de feriados ANBIMA, que é manutenção anual para ganhar um dia de
 * conveniência.
 */
export function weekendOnlyGap(
  coveredThrough: string,
  through: string,
): boolean {
  if (coveredThrough >= through) return true;

  for (
    let cursor = addDays(coveredThrough, 1);
    cursor <= through;
    cursor = addDays(cursor, 1)
  ) {
    if (!isWeekend(cursor)) return false;
  }
  return true;
}
