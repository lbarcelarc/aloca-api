import Decimal from 'decimal.js';
import { compoundFactor } from './compound-factor.util';
import { cdiFixture } from '../cdi-series.fixture';
import { DailyRate } from '../market-data.types';

const ONE_HUNDRED_PERCENT = new Decimal(100);
const CDB_115 = new Decimal(115);

describe('compoundFactor', () => {
  it('devolve 1 quando não há dia útil no intervalo', () => {
    // Aplicou na sexta e resgatou na segunda: nenhum dia acresce. É
    // diferente de "não temos a série", e quem distingue é o
    // SeriesCoverage — aqui os dois seriam 1.
    expect(compoundFactor([], CDB_115).toString()).toBe('1');
  });

  it('aplica o percentual sobre a TAXA DIÁRIA, não sobre o fator', () => {
    const rates: DailyRate[] = [
      { referenceDate: '2026-03-02', dailyRate: new Decimal('0.05') },
    ];

    // 1 + (0.05/100 × 1.15) = 1.000575
    expect(compoundFactor(rates, CDB_115).toFixed(8)).toBe('1.00057500');

    // E não 1.0005^1.15 (= 1.00057499...), que é o erro de aplicar o
    // percentual sobre o fator. A diferença é pequena por dia e vira
    // dinheiro em 252 deles.
    expect(compoundFactor(rates, CDB_115).toFixed(8)).not.toBe(
      new Decimal('1.0005').pow(1.15).toFixed(8),
    );
  });

  it('acumula na ordem de grandeza do CDI real em um ano', () => {
    const factor = compoundFactor(
      cdiFixture('2025-01-02', 252),
      ONE_HUNDRED_PERCENT,
    );

    // ~0,0505% ao dia útil por 252 dias ≈ 13,6% no ano.
    expect(factor.toNumber()).toBeGreaterThan(1.13);
    expect(factor.toNumber()).toBeLessThan(1.14);
  });

  describe('a propriedade: período partido == período inteiro', () => {
    /**
     * `fator([a,c)) === fator([a,b)) × fator([b,c))` para TODO ponto de
     * corte.
     *
     * ⚠️ **ELA TEM DOIS CONSUMIDORES, e o segundo chegou em 09/09/2026.**
     * Nasceu para o resgate de renda fixa — um CDB de dois anos tem que bater
     * com a emenda dos seus vinte e quatro meses. Hoje ela também é o que
     * sustenta a COMPARAÇÃO CONTRA O CDI do ganho mensal
     * (`patrimony-snapshot.service.ts`, `cdiReturnsByMonth`): a série de
     * patrimônio pede UMA janela para a faixa inteira e a corta por mês em
     * memória, em vez de uma janela por mês, porque 69 pontos seriam 69 idas
     * ao banco. Cortar só é equivalente a pedir separado por causa desta
     * propriedade.
     *
     * Quem for afrouxar isto achando que é só do resgate quebra aquela
     * leitura junto — **e quebra em silêncio**, porque o "% do CDI" continua
     * saindo, só que errado.
     *
     * Não é curiosidade matemática: é o que torna o cálculo verificável.
     * Um CDB de dois anos e a emenda dos seus vinte e quatro meses têm que
     * dar o mesmo número — se não derem, há dia contado duas vezes ou
     * nenhuma, que é erro pequeno, silencioso e cumulativo.
     *
     * O teste percorre TODOS os cortes possíveis em vez de escolher um:
     * um corte só passaria por acaso justamente onde o intervalo estivesse
     * certo.
     *
     * A comparação é em 16 CASAS, que é a escala do fator na convenção da
     * B3 — e não é afrouxamento para o teste passar: a multiplicação feita
     * AQUI, no teste, roda na precisão default do decimal.js (20 dígitos
     * significativos) e arredonda no 20º, enquanto o produtório interno usa
     * 60. A divergência é dessa conta, não do cálculo, e vive na ordem de
     * 1e-20. Um dia a mais ou a menos mexeria na 5ª casa.
     */
    const series = cdiFixture('2025-06-02', 60);
    const whole = compoundFactor(series, CDB_115);

    it.each(Array.from({ length: series.length + 1 }, (_, i) => i))(
      'corte no dia %i',
      (cut) => {
        const left = compoundFactor(series.slice(0, cut), CDB_115);
        const right = compoundFactor(series.slice(cut), CDB_115);

        expect(left.times(right).toFixed(16)).toBe(whole.toFixed(16));
      },
    );

    it('vale para três pedaços emendados, não só para dois', () => {
      const a = compoundFactor(series.slice(0, 7), CDB_115);
      const b = compoundFactor(series.slice(7, 41), CDB_115);
      const c = compoundFactor(series.slice(41), CDB_115);

      expect(a.times(b).times(c).toFixed(16)).toBe(whole.toFixed(16));
    });

    it('QUEBRA se um dia for contado duas vezes — o teste não é vazio', () => {
      const duplicated = [
        ...series.slice(0, 30),
        series[29],
        ...series.slice(30),
      ];

      expect(compoundFactor(duplicated, CDB_115).toFixed(16)).not.toBe(
        whole.toFixed(16),
      );
    });
  });
});
