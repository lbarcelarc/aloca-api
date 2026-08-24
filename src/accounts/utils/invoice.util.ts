/**
 * A regra de fechamento do cartão, isolada em função PURA.
 *
 * Vive aqui, e não dentro de um service, porque é a única aritmética do
 * cartão que erra em silêncio: um `<` no lugar de um `<=` move uma compra
 * de mês sem mudar nenhum total anual, e nenhum relatório denuncia. Função
 * pura é o que permite o teste de propriedade em `invoice.util.spec.ts`,
 * que é a defesa de verdade — caso a caso não cobre 365 datas por
 * configuração de cartão.
 *
 * DUAS CONVENÇÕES ESTÃO CONGELADAS AQUI, e as duas foram escolhidas:
 *
 * 1. **A fatura é identificada pelo mês do VENCIMENTO**, não pelo mês em
 *    que fecha. Com fechamento 25 e vencimento 5, a compra de 26/08 fecha
 *    em 25/09 e vence em 05/10: a fatura dela é OUTUBRO. É o mês em que o
 *    dinheiro sai da conta bancária, que é a pergunta de planejamento.
 *    O custo, que é real: essa compra aparece no orçamento de outubro,
 *    dois meses depois de ter sido feita. Por isso a convenção VIAJA NO
 *    PAYLOAD (`convention` em `CardInvoice`), como `answers` faz no
 *    snapshot — a tela nunca infere qual mês é.
 *
 * 2. **O fechamento é INCLUSIVO**: compra no dia 25 entra na fatura que
 *    fecha no dia 25. É o comportamento da maioria dos emissores, e é
 *    decisão gravada e testada em vez de um operador de comparação
 *    escondido numa linha.
 *
 * O dia é sempre CLAMPADO ao último dia do mês, mesma regra que
 * `addMonths` já usa nas parcelas: fechamento 31 fecha em 30/11 e em
 * 28/02. A propriedade que isso preserva — e que o teste prova — é que
 * toda data cai em EXATAMENTE uma fatura: nenhuma em duas, nenhuma em
 * nenhuma, e faturas consecutivas são adjacentes sem buraco.
 */

/** Um mês, sem dia. Evita passar 'YYYY-MM-DD' onde só o mês importa. */
interface YearMonth {
  year: number;
  month: number; // 1-12
}

export interface CardCycle {
  closingDay: number;
  dueDay: number;
}

export interface CardInvoicePlacement {
  /** Dia 1 do mês de VENCIMENTO — o `competenceDate` das linhas. */
  referenceMonth: string;
  /** Vencimento da fatura, já clampado ao último dia do mês. */
  dueDate: string;
  /** Data em que o ciclo desta fatura fechou (ou fecha). */
  closingDate: string;
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shiftMonth({ year, month }: YearMonth, months: number): YearMonth {
  const zeroBased = month - 1 + months;
  return {
    year: year + Math.floor(zeroBased / 12),
    month: (((zeroBased % 12) + 12) % 12) + 1,
  };
}

function toIsoDate({ year, month }: YearMonth, day: number): string {
  const clamped = Math.min(day, lastDayOfMonth(year, month));
  return `${year}-${String(month).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

function firstOfMonth({ year, month }: YearMonth): string {
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

/**
 * Em qual fatura cai uma compra feita em `purchaseDate`.
 *
 * O mês de vencimento é o mês do fechamento quando `dueDay > closingDay`
 * (fecha dia 25, vence dia 28: mesmo mês) e o seguinte quando não é
 * (fecha dia 25, vence dia 5: mês seguinte). `dueDay === closingDay` cai
 * no mês SEGUINTE de propósito: fechar e vencer no mesmo dia não é
 * produto real, e a escolha precisa ser determinística em vez de depender
 * de qual lado do `>` alguém escreveu.
 */
export function placeCardPurchase(
  purchaseDate: string,
  cycle: CardCycle,
): CardInvoicePlacement {
  const [year, month, day] = purchaseDate.split('-').map(Number);
  const purchaseMonth: YearMonth = { year, month };

  const closingDayThisMonth = Math.min(
    cycle.closingDay,
    lastDayOfMonth(year, month),
  );

  // INCLUSIVO: compra no próprio dia do fechamento entra nesta fatura.
  const closingMonth =
    day <= closingDayThisMonth ? purchaseMonth : shiftMonth(purchaseMonth, 1);

  const dueMonth =
    cycle.dueDay > cycle.closingDay
      ? closingMonth
      : shiftMonth(closingMonth, 1);

  return {
    referenceMonth: firstOfMonth(dueMonth),
    dueDate: toIsoDate(dueMonth, cycle.dueDay),
    closingDate: toIsoDate(closingMonth, cycle.closingDay),
  };
}

/**
 * O caminho inverso, para a fatura já gravada: dado o mês de referência
 * (que é o mês de vencimento), quando o ciclo dela fechou.
 *
 * Existe para a fatura derivada poder dizer se já fechou, sem reabrir a
 * regra de colocação. NÃO reatribui compra nenhuma — a atribuição está
 * congelada em `competenceDate` desde o nascimento da linha.
 */
export function closingDateOfInvoice(
  referenceMonth: string,
  cycle: CardCycle,
): string {
  const [year, month] = referenceMonth.split('-').map(Number);
  const dueMonth: YearMonth = { year, month };
  const closingMonth =
    cycle.dueDay > cycle.closingDay ? dueMonth : shiftMonth(dueMonth, -1);
  return toIsoDate(closingMonth, cycle.closingDay);
}

export function dueDateOfInvoice(
  referenceMonth: string,
  cycle: CardCycle,
): string {
  const [year, month] = referenceMonth.split('-').map(Number);
  return toIsoDate({ year, month }, cycle.dueDay);
}
