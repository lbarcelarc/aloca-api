import {
  closingDateOfInvoice,
  dueDateOfInvoice,
  lastDayOfMonth,
  placeCardPurchase,
} from './invoice.util';

/** Todas as datas de um ano, em ordem. */
function everyDayOf(year: number): string[] {
  const days: string[] = [];
  for (let month = 1; month <= 12; month++) {
    for (let day = 1; day <= lastDayOfMonth(year, month); day++) {
      days.push(
        `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      );
    }
  }
  return days;
}

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

describe('placeCardPurchase', () => {
  const cycle = { closingDay: 25, dueDay: 5 };

  it('compra antes do fechamento cai na fatura que vence no mês seguinte', () => {
    const invoice = placeCardPurchase('2026-08-24', cycle);

    expect(invoice.closingDate).toBe('2026-08-25');
    expect(invoice.referenceMonth).toBe('2026-09-01');
    expect(invoice.dueDate).toBe('2026-09-05');
  });

  it('compra depois do fechamento pula uma fatura inteira', () => {
    const invoice = placeCardPurchase('2026-08-26', cycle);

    expect(invoice.closingDate).toBe('2026-09-25');
    expect(invoice.referenceMonth).toBe('2026-10-01');
    expect(invoice.dueDate).toBe('2026-10-05');
  });

  /**
   * A decisão do enunciado: INCLUSIVO. O teste existe porque este é o
   * ponto que erra em silêncio — trocar `<=` por `<` move a compra de mês
   * sem alterar nenhum total anual.
   */
  it('compra NO DIA do fechamento entra na fatura que fecha naquele dia', () => {
    const invoice = placeCardPurchase('2026-08-25', cycle);

    expect(invoice.closingDate).toBe('2026-08-25');
    expect(invoice.referenceMonth).toBe('2026-09-01');
  });

  it('vencimento depois do fechamento vence no MESMO mês do fechamento', () => {
    const invoice = placeCardPurchase('2026-08-10', {
      closingDay: 25,
      dueDay: 28,
    });

    expect(invoice.closingDate).toBe('2026-08-25');
    expect(invoice.referenceMonth).toBe('2026-08-01');
    expect(invoice.dueDate).toBe('2026-08-28');
  });

  it('fechamento e vencimento no mesmo dia vencem no mês seguinte', () => {
    const invoice = placeCardPurchase('2026-08-10', {
      closingDay: 10,
      dueDay: 10,
    });

    expect(invoice.closingDate).toBe('2026-08-10');
    expect(invoice.referenceMonth).toBe('2026-09-01');
    expect(invoice.dueDate).toBe('2026-09-10');
  });

  describe('fechamento em dia que não existe no mês', () => {
    const dia31 = { closingDay: 31, dueDay: 10 };

    it('clampa o fechamento ao último dia do mês curto', () => {
      expect(placeCardPurchase('2026-11-30', dia31).closingDate).toBe(
        '2026-11-30',
      );
      expect(placeCardPurchase('2026-02-28', dia31).closingDate).toBe(
        '2026-02-28',
      );
    });

    it('a compra no último dia de novembro fecha em novembro, não em dezembro', () => {
      const invoice = placeCardPurchase('2026-11-30', dia31);

      expect(invoice.referenceMonth).toBe('2026-12-01');
      expect(invoice.dueDate).toBe('2026-12-10');
    });

    it('vencimento em dia 31 também é clampado', () => {
      const invoice = placeCardPurchase('2026-01-15', {
        closingDay: 10,
        dueDay: 31,
      });

      expect(invoice.dueDate).toBe('2026-02-28');
    });
  });

  /**
   * O TESTE DE PROPRIEDADE, que é a defesa de verdade: caso a caso não
   * cobre 365 datas × N configurações de cartão.
   *
   * A propriedade que importa não é "a função devolve algo" (é total por
   * construção), é que a SÉRIE de faturas não tem buraco nem sobreposição:
   * percorrendo o ano dia a dia, o mês da fatura nunca anda para trás e
   * nunca pula um mês. Se andasse para trás, duas faturas conteriam a
   * mesma data; se pulasse, existiria fatura sem nenhuma data possível —
   * um mês em que nada do que se comprasse seria cobrado.
   */
  describe('propriedade: toda data cai em exatamente uma fatura', () => {
    const configuracoes = [
      { closingDay: 1, dueDay: 10 },
      { closingDay: 5, dueDay: 15 },
      { closingDay: 10, dueDay: 5 },
      { closingDay: 15, dueDay: 15 },
      { closingDay: 25, dueDay: 5 },
      { closingDay: 25, dueDay: 28 },
      { closingDay: 28, dueDay: 1 },
      { closingDay: 30, dueDay: 12 },
      { closingDay: 31, dueDay: 10 },
      { closingDay: 31, dueDay: 31 },
    ];

    it.each(configuracoes)(
      'fechamento $closingDay / vencimento $dueDay: série sem buraco e sem sobreposição',
      (cycle) => {
        // 2028 é bissexto: fevereiro com 29 dias entra na varredura.
        for (const year of [2026, 2027, 2028]) {
          let previous: string | null = null;

          for (const day of everyDayOf(year)) {
            const { referenceMonth } = placeCardPurchase(day, cycle);

            if (previous !== null) {
              const step = monthsBetween(previous, referenceMonth);
              // 0 = mesma fatura, 1 = a próxima. Nunca -1 (data em duas
              // faturas) e nunca 2+ (fatura sem data possível).
              expect(step === 0 || step === 1).toBe(true);
            }
            previous = referenceMonth;
          }
        }
      },
    );

    /**
     * Contiguidade, e NÃO "12 faturas por ano": varrer um ano-calendário
     * cruza 12 ou 13 meses de fatura conforme a configuração — uma compra
     * de dezembro vence em janeiro do ano seguinte, e uma de 31/12 pode
     * vencer em fevereiro. Fixar 12 testaria o calendário, não a regra.
     * O que a regra promete é que os meses alcançados formam uma corrida
     * SEM BURACO: se faltasse um mês no meio, existiria fatura que nenhuma
     * compra do ano poderia alimentar.
     */
    it.each(configuracoes)(
      'fechamento $closingDay / vencimento $dueDay: os meses alcançados são consecutivos',
      (cycle) => {
        const meses = [
          ...new Set(
            everyDayOf(2027).map(
              (day) => placeCardPurchase(day, cycle).referenceMonth,
            ),
          ),
        ].sort();

        const span = monthsBetween(meses[0], meses[meses.length - 1]) + 1;
        expect(meses.length).toBe(span);
        expect(meses.length).toBeGreaterThanOrEqual(12);
      },
    );

    it.each(configuracoes)(
      'fechamento $closingDay / vencimento $dueDay: o inverso devolve o ciclo da mesma fatura',
      (cycle) => {
        for (const day of everyDayOf(2027)) {
          const placement = placeCardPurchase(day, cycle);

          expect(closingDateOfInvoice(placement.referenceMonth, cycle)).toBe(
            placement.closingDate,
          );
          expect(dueDateOfInvoice(placement.referenceMonth, cycle)).toBe(
            placement.dueDate,
          );
        }
      },
    );
  });
});
