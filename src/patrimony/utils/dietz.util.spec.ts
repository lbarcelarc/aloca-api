import Decimal from 'decimal.js';
import {
  DatedFlow,
  MIN_EXPOSURE_RATIO,
  dietzDenominator,
  exposureRatio,
} from './dietz.util';

const d = (value: string) => new Decimal(value);
const flow = (day: number, amount: string): DatedFlow => ({
  date: `2026-06-${String(day).padStart(2, '0')}`,
  amount: d(amount),
});

/** A rentabilidade em si, para os casos medidos no docblock do util. */
function rentabilidade(
  startValue: string,
  endValue: string,
  flows: DatedFlow[],
  month = '2026-06',
): string {
  const inicio = d(startValue);
  const fim = d(endValue);
  const total = flows.reduce((a, f) => a.plus(f.amount), d('0'));
  const ganho = fim.minus(inicio).minus(total);
  const den = dietzDenominator(inicio, flows, month);
  return ganho.dividedBy(den).times(100).toFixed(2);
}

describe('dietzDenominator', () => {
  it('sem fluxo, o denominador é o próprio patrimônio inicial', () => {
    // O caso que elimina a média das pontas: ela daria 2,96% onde a
    // resposta é 3,00%, porque V_fim já contém o ganho que se quer medir.
    expect(dietzDenominator(d('10000'), [], '2026-06').toFixed(2)).toBe(
      '10000.00',
    );
    expect(rentabilidade('10000', '10300', [])).toBe('3.00');
  });

  it('O DIA IMPORTA: o mesmo aporte cedo e tarde dá rentabilidades diferentes', () => {
    // É o teste que separa Dietz dos denominadores simples. `G/V_ini` e
    // `G/(V_ini+F)` dariam o MESMO número nos dois — são cegas ao dia.
    const tarde = rentabilidade('10000', '15100', [flow(25, '5000')]);
    const cedo = rentabilidade('10000', '15100', [flow(1, '5000')]);

    expect(tarde).toBe('0.92');
    expect(cedo).toBe('0.67');
    expect(tarde).not.toBe(cedo);
  });

  it('aporte no ÚLTIMO dia não conta no mês', () => {
    // Peso zero, e é a mesma regra do intervalo semiaberto do CDI: dinheiro
    // que chega no último dia não rendeu naquele mês.
    const den = dietzDenominator(d('10000'), [flow(30, '5000')], '2026-06');
    expect(den.toFixed(2)).toBe('10000.00');
  });

  it('resgate reduz o denominador na proporção do tempo que faltava', () => {
    const den = dietzDenominator(d('10000'), [flow(5, '-5000')], '2026-06');
    // 10.000 − 5.000 × (30−5)/30
    expect(den.toFixed(2)).toBe('5833.33');
  });

  it('respeita o tamanho do MÊS, não 30 fixo', () => {
    // Fevereiro tem 28: o mesmo dia pesa diferente. Um 30 escrito à mão
    // erraria todo fevereiro e todo mês de 31 sem nada denunciar.
    const fevereiro = dietzDenominator(
      d('1000'),
      [{ date: '2026-02-14', amount: d('280') }],
      '2026-02',
    );
    // 1.000 + 280 × (28−14)/28 = 1.140
    expect(fevereiro.toFixed(2)).toBe('1140.00');
  });

  it('primeiro mês partindo do ZERO tem denominador válido', () => {
    // `G/V_ini` seria divisão por zero aqui. Dietz não precisa de recusa: o
    // aporte do dia 1 é o capital exposto.
    const den = dietzDenominator(d('0'), [flow(1, '5000')], '2026-06');
    expect(den.greaterThan(0)).toBe(true);
    expect(rentabilidade('0', '5050', [flow(1, '5000')])).toBe('1.03');
  });
});

/**
 * ⚠️ ESTES TESTES FIXAM O CRITÉRIO, NÃO O NÚMERO.
 *
 * `MIN_EXPOSURE_RATIO` é provisório e vai ser recalibrado quando houver
 * carteira real. Se estes testes fixassem "recusa abaixo de 25%", calibrar
 * exigiria reescrevê-los — e um teste que precisa ser reescrito para o
 * código mudar de valor não protege o código, protege o valor.
 *
 * Então eles derivam a fronteira DA PRÓPRIA CONSTANTE. Trocar o número em
 * `dietz.util.ts` mantém todos verdes; trocar o SIGNIFICADO da razão
 * derruba.
 */
describe('exposureRatio — o critério da quinta recusa', () => {
  const DIAS = 30;

  /** Um capital único, presente por `dias` dias de um mês de 30. */
  function exposicaoDe(dias: number): Decimal {
    const entrada = DIAS - dias;
    const inicio = d('0');
    const flows = entrada === 0 ? [flow(1, '10000')] : [flow(entrada, '10000')];
    const den = dietzDenominator(inicio, flows, '2026-06');
    return exposureRatio(den, inicio, d('10000'))!;
  }

  it('A RAZÃO É A FRAÇÃO DO MÊS EXPOSTA — é isso que ela significa', () => {
    // A propriedade que dá sentido ao limiar: para um capital único
    // presente por `d` dias, o denominador é V×d/D e o pico é V, então a
    // razão é d/D. Sem ela, o número do limiar seria arbitrário.
    for (const dias of [3, 7, 15, 22, 29]) {
      const esperado = new Decimal(dias).dividedBy(DIAS);
      expect(exposicaoDe(dias).toFixed(4)).toBe(esperado.toFixed(4));
    }
  });

  it('a fronteira sai da CONSTANTE: um dia abaixo recusa, um dia acima aceita', () => {
    // `dias` equivalente ao limiar atual, seja ele qual for.
    const diasNoLimiar = MIN_EXPOSURE_RATIO.times(DIAS).toNumber();
    const abaixo = Math.floor(diasNoLimiar) - 1;
    const acima = Math.ceil(diasNoLimiar) + 1;

    expect(exposicaoDe(abaixo).lessThan(MIN_EXPOSURE_RATIO)).toBe(true);
    expect(exposicaoDe(acima).greaterThanOrEqualTo(MIN_EXPOSURE_RATIO)).toBe(
      true,
    );
  });

  it('o limiar fica numa faixa defensável — nem tudo passa, nem tudo recusa', () => {
    // Não fixa o valor; fixa que ele é um LIMIAR, e não 0 (que aceitaria o
    // caso de 6,00% medido) nem 1 (que recusaria todo mês com aporte).
    expect(MIN_EXPOSURE_RATIO.greaterThan(0)).toBe(true);
    expect(MIN_EXPOSURE_RATIO.lessThan(1)).toBe(true);
  });

  it('os casos MEDIDOS caem dos lados certos do critério', () => {
    // "vendeu tudo no dia 5" foi o caso que motivou a recusa: R$ 100 de
    // ganho virando 6,00%.
    //
    // ⚠️ É ESTE TESTE QUE LIMITA A CALIBRAÇÃO POR BAIXO, e de propósito:
    // medido em 09/09/2026, o limiar passa em 0,25 / 0,40 / 0,60 e FALHA em
    // 0,10, porque abaixo de ~0,17 o caso dos 6,00% voltaria a ser aceito.
    // Quem for recalibrar com carteira real pode subir à vontade; para
    // descer abaixo disso precisa argumentar contra a medição.
    const vendeuCedo = exposureRatio(
      dietzDenominator(d('10000'), [flow(5, '-10000')], '2026-06'),
      d('10000'),
      d('100'),
    )!;
    const vendeuTarde = exposureRatio(
      dietzDenominator(d('10000'), [flow(28, '-10000')], '2026-06'),
      d('10000'),
      d('100'),
    )!;

    expect(vendeuCedo.lessThan(MIN_EXPOSURE_RATIO)).toBe(true);
    expect(vendeuTarde.greaterThanOrEqualTo(MIN_EXPOSURE_RATIO)).toBe(true);
  });

  it('carteira vazia nas duas pontas devolve null, não uma divisão por zero', () => {
    expect(exposureRatio(d('0'), d('0'), d('0'))).toBeNull();
  });

  it('o pico é o MAIOR das pontas, não o inicial', () => {
    // Quem começou do zero e terminou com 5.000 tem pico 5.000. Usando só
    // o inicial, a razão seria divisão por zero no primeiro mês — que é
    // justamente o mês que Dietz sabe calcular.
    const razao = exposureRatio(d('4833.33'), d('0'), d('5050'));
    expect(razao).not.toBeNull();
    expect(razao!.greaterThan(MIN_EXPOSURE_RATIO)).toBe(true);
  });
});
