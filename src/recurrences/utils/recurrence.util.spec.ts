import {
  HORIZONTE_MESES,
  HORIZONTE_MESES_CARTAO,
  OcorrenciaDuplicadaError,
  horizonteDe,
  limiteDoHorizonte,
  ocorrenciasAte,
  PlanoDaRegra,
} from './recurrence.util';

const HOJE = '2026-09-15';

function plano(over: Partial<PlanoDaRegra> = {}): PlanoDaRegra {
  return {
    startDate: '2026-09-01',
    firstDueDate: '2026-09-10',
    intervalMonths: 1,
    endDate: null,
    maxOccurrences: null,
    cycle: null,
    ...over,
  };
}

function ate(p: PlanoDaRegra, hoje = HOJE) {
  return ocorrenciasAte(p, limiteDoHorizonte(hoje, p.cycle));
}

describe('plano de ocorrências de uma regra', () => {
  /**
   * ⚠️ O TESTE DERIVA A FRONTEIRA DA CONSTANTE, e nunca escreve `12`.
   *
   * O horizonte é um palpite com critério escrito ("até onde alguma tela
   * existente consegue pedir"), na mesma forma de `MIN_EXPOSURE_RATIO` e
   * do limiar do yield on cost. Um teste com `12` no corpo fixaria o
   * palpite: recalibrar derrubaria testes que não têm nada a dizer sobre
   * a mudança, e é assim que um critério vira folclore.
   *
   * Medido: com o horizonte em 12, 18 ou 6, este teste passa. É o
   * desenho.
   */
  it('materializa o mês corrente mais o horizonte, e a fronteira sai da constante', () => {
    const o = ate(plano());

    expect(o).toHaveLength(HORIZONTE_MESES + 1);
    expect(o[0].competenceDate).toBe('2026-09-01');
    expect(o[o.length - 1].competenceDate).toBe(limiteDoHorizonte(HOJE, null));
  });

  it('o passo anual dá uma ocorrência por ano dentro do mesmo horizonte', () => {
    const o = ate(plano({ intervalMonths: 12 }));

    expect(o.map((x) => x.competenceDate)).toEqual([
      '2026-09-01',
      '2027-09-01',
    ]);
  });

  /**
   * A âncora é sempre `startDate`, nunca a ocorrência anterior. Encadear
   * a partir da anterior produziria 31/01 -> 28/02 -> 28/03: o dia
   * clampado uma vez nunca mais voltaria.
   */
  it('o dia 31 é clampado em fevereiro e VOLTA em março', () => {
    const o = ocorrenciasAte(
      plano({ startDate: '2027-01-31', firstDueDate: '2027-01-31' }),
      '2027-04-01',
    );

    expect(o.map((x) => x.dueDate)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
  });

  it('o fim por DATA corta pela data do evento, não pela competência', () => {
    const o = ate(plano({ endDate: '2026-11-30' }));

    expect(o.map((x) => x.competenceDate)).toEqual([
      '2026-09-01',
      '2026-10-01',
      '2026-11-01',
    ]);
  });

  it('o fim por CONTAGEM corta pelo índice, e o índice ignora o horizonte', () => {
    const o = ate(plano({ maxOccurrences: 3 }));

    expect(o).toHaveLength(3);
    expect(o[2].index).toBe(2);
  });

  it('regra que já acabou não produz ocorrência nenhuma', () => {
    expect(
      ate(plano({ startDate: '2026-09-01', endDate: '2026-08-31' })),
    ).toEqual([]);
  });

  describe('cartão', () => {
    const cycle = { closingDay: 25, dueDay: 5 };

    it('usa o horizonte CURTO, que é outra constante', () => {
      expect(horizonteDe(cycle)).toBe(HORIZONTE_MESES_CARTAO);
      expect(horizonteDe(null)).toBe(HORIZONTE_MESES);

      const noCartao = ate(plano({ firstDueDate: null, cycle }));
      const naConta = ate(plano());

      // A janela do cartão é medida na COMPETÊNCIA, que é a fatura — e a
      // fatura cai um ou dois meses depois da compra. Por isso a série
      // não tem `HORIZONTE + 1` pontos: ela tem os que couberem até o
      // limite curto. O que importa é o teto e o contraste.
      expect(
        noCartao[noCartao.length - 1].competenceDate <=
          limiteDoHorizonte(HOJE, cycle),
      ).toBe(true);
      expect(noCartao.length).toBeLessThan(naConta.length);
    });

    /**
     * A competência de uma ocorrência de cartão sai da MESMA
     * `placeCardPurchase` que a compra avulsa usa. Uma segunda regra de
     * fechamento aqui moveria dinheiro de mês sem alterar nenhum total
     * anual, e nenhum relatório denunciaria.
     */
    it('a competência é a fatura, não o mês da compra', () => {
      const o = ocorrenciasAte(
        plano({ startDate: '2026-09-26', firstDueDate: null, cycle }),
        '2026-12-01',
      );

      // compra em 26/09 passa do fechamento (25): fecha em 25/10 e vence
      // em 05/11, logo é a fatura de NOVEMBRO.
      expect(o[0]).toMatchObject({
        purchaseDate: '2026-09-26',
        competenceDate: '2026-11-01',
        dueDate: '2026-11-05',
      });
    });

    /**
     * PROPRIEDADE, e não caso a caso: a competência nunca anda para trás
     * e nunca repete, em nenhum dia de início e em nenhuma configuração
     * de cartão. Repetir significaria duas ocorrências na mesma fatura
     * disputando a unique do banco; andar para trás significaria a série
     * voltando no tempo.
     */
    it('a competência é estritamente crescente para todo dia ADMITIDO e todo cartão', () => {
      const cartoes = [
        { closingDay: 1, dueDay: 10 },
        { closingDay: 5, dueDay: 5 },
        { closingDay: 15, dueDay: 25 },
        { closingDay: 25, dueDay: 5 },
        { closingDay: 28, dueDay: 1 },
        { closingDay: 31, dueDay: 10 },
      ];

      for (const c of cartoes) {
        // 1 a 28: é o domínio que `RecurrencesService.create` admite em
        // cartão, e o teste seguinte mostra por que o 29 ficou de fora.
        for (let dia = 1; dia <= 28; dia++) {
          const start = `2026-10-${String(dia).padStart(2, '0')}`;
          const o = ocorrenciasAte(
            plano({ startDate: start, firstDueDate: null, cycle: c }),
            '2029-10-01',
          );
          const meses = o.map((x) => x.competenceDate);
          for (let i = 1; i < meses.length; i++) {
            expect(meses[i] > meses[i - 1]).toBe(true);
          }
          expect(new Set(meses).size).toBe(meses.length);
        }
      }
    });

    /**
     * ⚠️ O CASO QUE A PROPRIEDADE ACHOU, e que virou regra de criação.
     *
     * Com fechamento no dia 28 e início no dia 29: a cobrança de
     * 29/01 passa do fechamento e cai na fatura que fecha em 28/02; a de
     * fevereiro, clampada para 28/02, cai NA MESMA. Duas compras numa
     * fatura é o certo num cartão de verdade e não cabe no modelo, onde a
     * ocorrência é uma por (regra, competência).
     *
     * Este teste fixa o motivo da recusa: se um dia a colocação mudar e o
     * caso deixar de colidir, ele falha e a recusa pode sair.
     */
    it('dia 29 com fechamento no 28 COLIDE — é a razão da recusa na criação', () => {
      expect(() =>
        ocorrenciasAte(
          plano({
            startDate: '2026-10-29',
            firstDueDate: null,
            cycle: { closingDay: 28, dueDay: 1 },
          }),
          '2027-06-01',
        ),
      ).toThrow(OcorrenciaDuplicadaError);
    });
  });

  /**
   * Estado impossível pelo CHECK do banco (`intervalMonths >= 1`), e
   * mesmo assim tratado: a alternativa seria a unique estourar como 500
   * três camadas acima, com a causa fora de vista. Erro de FORMA da série
   * fala de si.
   */
  it('duas ocorrências na mesma competência estouram com erro nomeado', () => {
    expect(() =>
      ocorrenciasAte(plano({ intervalMonths: 0 }), '2026-12-01'),
    ).toThrow(OcorrenciaDuplicadaError);
  });
});
