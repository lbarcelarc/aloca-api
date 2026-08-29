import Decimal from 'decimal.js';
import { ProviderSplit } from '../quote-provider.client';
import {
  SPLIT_DATE_TOLERANCE_DAYS,
  cumulativeSplitFactorAfter,
  matchesRegisteredSplit,
  unregisteredSplits,
} from './split-match.util';

/** Desdobramento 1:2 (o `2:1` do provedor), como o WEGE3 de 28/04/2021. */
const SPLIT_2 = (date = '2021-04-28'): ProviderSplit => ({
  date,
  from: 1,
  to: 2,
  label: '2:1',
});

describe('matchesRegisteredSplit — a janela de ±5 dias', () => {
  it('CASA com o lançamento 3 dias antes do pregão ex', () => {
    // O ledger costuma trazer a data da deliberação; o provedor marca o
    // ex. Alguns dias de diferença é o caso NORMAL, não a exceção.
    expect(
      matchesRegisteredSplit(SPLIT_2(), {
        date: '2021-04-25',
        from: 1,
        to: 2,
      }),
    ).toBe(true);
  });

  it('CASA nos dois sentidos: 3 dias DEPOIS também', () => {
    expect(
      matchesRegisteredSplit(SPLIT_2(), {
        date: '2021-05-01',
        from: 1,
        to: 2,
      }),
    ).toBe(true);
  });

  it('casa no LIMITE exato da janela, nos dois sentidos', () => {
    expect(SPLIT_DATE_TOLERANCE_DAYS).toBe(5);
    expect(
      matchesRegisteredSplit(SPLIT_2(), { date: '2021-04-23', from: 1, to: 2 }),
    ).toBe(true);
    expect(
      matchesRegisteredSplit(SPLIT_2(), { date: '2021-05-03', from: 1, to: 2 }),
    ).toBe(true);
  });

  it('RECUSA a 7 dias, mesmo com a razão idêntica', () => {
    // Papel que desdobra costuma desdobrar de novo com a MESMA razão. Sem
    // o limite de data, o evento antigo explicaria o novo e o que falta
    // nunca apareceria. Medido no provedor: MGLU3 tem dois `8:1`.
    expect(
      matchesRegisteredSplit(SPLIT_2(), { date: '2021-04-21', from: 1, to: 2 }),
    ).toBe(false);
    expect(
      matchesRegisteredSplit(SPLIT_2(), { date: '2021-05-05', from: 1, to: 2 }),
    ).toBe(false);
  });
});

describe('matchesRegisteredSplit — a razão', () => {
  it('RECUSA razão diferente DENTRO da janela', () => {
    // Um 1:3 lançado não explica um 1:2 do provedor: são dois eventos, e
    // casá-los faria o que falta sumir do relatório.
    expect(
      matchesRegisteredSplit(SPLIT_2(), { date: '2021-04-28', from: 1, to: 3 }),
    ).toBe(false);
  });

  it('RECUSA o sentido invertido — grupamento não explica desdobramento', () => {
    expect(
      matchesRegisteredSplit(SPLIT_2(), { date: '2021-04-28', from: 2, to: 1 }),
    ).toBe(false);
  });

  it('CASA a mesma fração escrita de outro jeito (110:100 == 11:10)', () => {
    // O provedor usa as duas formas para o mesmo tipo de evento. Comparar
    // campo a campo acusaria evento faltando onde ele está lançado.
    const doProvedor: ProviderSplit = {
      date: '2025-03-18',
      from: 100,
      to: 110,
      label: '110:100',
    };
    expect(
      matchesRegisteredSplit(doProvedor, {
        date: '2025-03-18',
        from: 10,
        to: 11,
      }),
    ).toBe(true);
  });

  it('CASA grupamento, que a heurística de preço não cobre', () => {
    const grupamento: ProviderSplit = {
      date: '2024-05-27',
      from: 10,
      to: 1,
      label: '1:10',
    };
    expect(
      matchesRegisteredSplit(grupamento, {
        date: '2024-05-27',
        from: 10,
        to: 1,
      }),
    ).toBe(true);
  });
});

describe('unregisteredSplits', () => {
  const doProvedor = [
    SPLIT_2('2017-09-05'),
    SPLIT_2('2019-08-06'),
    { date: '2020-10-14', from: 1, to: 4, label: '4:1' },
  ];

  it('devolve só o que o ledger não tem, em ordem', () => {
    const faltando = unregisteredSplits(doProvedor, [
      { date: '2019-08-08', from: 1, to: 2 },
    ]);

    expect(faltando.map((s) => s.date)).toEqual(['2017-09-05', '2020-10-14']);
  });

  it('lista vazia quando está tudo lançado', () => {
    expect(
      unregisteredSplits(doProvedor, [
        { date: '2017-09-05', from: 1, to: 2 },
        { date: '2019-08-06', from: 1, to: 2 },
        { date: '2020-10-14', from: 1, to: 4 },
      ]),
    ).toEqual([]);
  });
});

describe('cumulativeSplitFactorAfter', () => {
  const splits = [
    SPLIT_2('2021-04-28'),
    { date: '2022-06-10', from: 1, to: 5, label: '5:1' },
  ];

  it('multiplica todos os splits POSTERIORES à data', () => {
    expect(cumulativeSplitFactorAfter('2020-01-02', splits).toString()).toBe(
      '10',
    );
    expect(cumulativeSplitFactorAfter('2021-12-31', splits).toString()).toBe(
      '5',
    );
    expect(cumulativeSplitFactorAfter('2023-01-02', splits).toString()).toBe(
      '1',
    );
  });

  it('o split do PRÓPRIO dia não entra', () => {
    // O fechamento daquele dia já é o primeiro pregão na proporção nova.
    // Incluí-lo aplicaria o ajuste duas vezes — 100% de erro num ponto.
    expect(cumulativeSplitFactorAfter('2021-04-28', splits).toString()).toBe(
      '5',
    );
  });

  it('desfaz o ajuste do provedor: o fechamento pré-split volta ao preço real', () => {
    // WEGE3 fechou 37,01 em 27/04/2021 na série AJUSTADA; o pregão real
    // daquele dia foi ~74,02, e é esse que multiplica a quantidade que o
    // ledger tinha naquela data.
    const ajustado = new Decimal('37.01');
    const fator = cumulativeSplitFactorAfter('2021-04-27', [SPLIT_2()]);
    expect(ajustado.times(fator).toFixed(2)).toBe('74.02');
  });
});
