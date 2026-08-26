import Decimal from 'decimal.js';
import { DailyRate } from '../market-data.types';

/**
 * Precisão alta e local, só para o produtório.
 *
 * O decimal.js arredonda a cada multiplicação pela precisão configurada
 * (20 dígitos significativos no default). Com algumas centenas de fatores
 * isso é irrelevante para o dinheiro, mas NÃO é irrelevante para a
 * propriedade que este cálculo precisa ter (ver abaixo): com folga de 60
 * dígitos, período partido e período inteiro batem muito além de qualquer
 * casa que vire centavo.
 */
const HighPrecision = Decimal.clone({ precision: 60 });

const HUNDRED = new HighPrecision(100);

/**
 * Fator de rendimento de um percentual do CDI sobre uma série de dias
 * úteis: `Π (1 + TDI_k × p/100)`, com `TDI_k = taxa_do_dia / 100`.
 *
 * É a convenção de mercado para "% do CDI" (B3/CETIP): o percentual
 * contratado incide sobre a TAXA DIÁRIA, linearmente, não sobre o fator
 * nem sobre a taxa anual. Um CDB a 115% do CDI não rende `CDI_anual ×
 * 1,15`; rende o produtório abaixo, e a diferença entre os dois é real.
 *
 * A base é 252 dias ÚTEIS, e ela não aparece como número aqui de
 * propósito: o expoente é a própria contagem de dias com taxa publicada.
 * O calendário de dias úteis é DERIVADO DA SÉRIE — dia sem publicação é
 * dia sem pregão —, o que evita uma tabela de feriados ANBIMA e, mais
 * importante, garante que o expoente use exatamente os dias que a fonte
 * reconheceu.
 *
 * ---
 * A PROPRIEDADE: período partido == período inteiro
 *
 * `fator([a,c)) === fator([a,b)) × fator([b,c))`, exatamente.
 *
 * Ela não é uma curiosidade matemática, é o que torna o cálculo
 * verificável: um CDB de dois anos e a soma dos seus vinte e quatro meses
 * têm que dar o mesmo número, senão há dia contado duas vezes ou nenhuma
 * — e dia contado a mais ou a menos num produtório é erro pequeno,
 * silencioso e cumulativo, exatamente o tipo que este projeto recusa em
 * dinheiro.
 *
 * Duas decisões existem para preservá-la:
 *
 * 1. INTERVALO SEMIABERTO `[de, até)`. Se o dia do resgate rendesse, o dia
 *    de emenda entre os dois pedaços renderia duas vezes.
 * 2. SEM O TRUNCAMENTO POR PASSO DA B3. A norma trunca o fator acumulado
 *    a 16 casas a cada dia; truncar o acumulador destrói a
 *    associatividade, porque o pedaço da direita recomeça de 1 e trunca em
 *    pontos diferentes. A divergência que isso introduz está na 16ª casa
 *    do fator (ordem de centavo por bilhão aplicado) e a
 *    composabilidade vale mais aqui.
 *
 * Série vazia devolve 1 (nenhum dia útil, nenhum rendimento). Distinguir
 * "não teve dia útil" de "não temos a série" é responsabilidade de quem
 * chama, e o `SeriesCoverage` existe para isso — aqui, os dois seriam 1.
 */
export function compoundFactor(
  rates: DailyRate[],
  percentageOfIndex: Decimal,
): Decimal {
  const percentage = new HighPrecision(percentageOfIndex.toString()).dividedBy(
    HUNDRED,
  );

  const factor = rates.reduce((acc, rate) => {
    const tdi = new HighPrecision(rate.dailyRate.toString()).dividedBy(HUNDRED);
    return acc.times(new HighPrecision(1).plus(tdi.times(percentage)));
  }, new HighPrecision(1));

  return new Decimal(factor.toString());
}
