import Decimal from 'decimal.js';
import { lastDayOf } from './month.util';

/** Um fluxo com o DIA em que atravessou a fronteira da carteira. */
export interface DatedFlow {
  /** `YYYY-MM-DD`. Em provento é a data-ex; em compra e venda, a do negócio. */
  date: string;
  /** Positivo entra na carteira (aporte), negativo sai (venda, provento). */
  amount: Decimal;
}

/**
 * RENTABILIDADE DO MÊS — Modified Dietz, e a escolha do denominador é a
 * decisão inteira deste arquivo.
 *
 * `G / (V_ini + Σ Fᵢ × pesoᵢ)`, com `pesoᵢ = (dias do mês − dia do fluxo) /
 * dias do mês`.
 *
 * ---
 * POR QUE NÃO OS DENOMINADORES SIMPLES
 *
 * Medido em 09/09/2026 sobre os mesmos cenários (V_ini 10.000, ganho real
 * de 100):
 *
 *     cenário                  G/V_ini   G/(V_ini+F)   média das pontas   Dietz
 *     aporte de 5.000 no dia 25  1,00%       0,67%           0,80%        0,92%
 *     aporte de 5.000 no dia 1   1,00%       0,67%           0,80%        0,67%
 *     mês sem fluxo (ganho 300)  3,00%       3,00%           2,96%        3,00%
 *
 * Três leituras, e as três eliminam candidatos:
 *
 * 1. **A média das pontas erra o caso mais fácil.** Num mês sem aporte
 *    nenhum ela dá 2,96% onde a resposta é 3,00%, porque `V_fim` já contém
 *    o ganho que se quer medir. Um denominador que erra quando nada
 *    acontece não merece os casos difíceis.
 * 2. **`G/V_ini` e `G/(V_ini+F)` são CEGAS AO DIA**: dão o mesmo número nas
 *    duas primeiras linhas, que são meses diferentes. Cada uma acerta uma e
 *    erra a outra — a primeira superestima quando o aporte é cedo, a
 *    segunda subestima em um terço quando é tarde.
 * 3. **Dietz é a única que se move**, e para o lado certo nas duas.
 *
 * **Capital investido (base de custo) ficou de fora por SIGNIFICADO, não por
 * dificuldade**: ele responde uma pergunta acumulada ("quanto meu dinheiro
 * cresceu desde que entrou"), e como denominador de um mês o capital de anos
 * atrás não é o capital em risco naquele mês.
 *
 * ---
 * O PESO É POR DIA CORRIDO, e a diferença para o CDI é deliberada
 *
 * A base 252 do CDI conta dia ÚTIL porque lá o rendimento só acresce em
 * pregão. Aqui o denominador mede EXPOSIÇÃO DE CAPITAL, e o dinheiro fica
 * exposto no fim de semana também. Usar dia útil aqui seria copiar a
 * convenção certa para o lugar errado — o mesmo erro que a regra das duas
 * contagens de dias (`daysElapsed` × `businessDays`) existe para evitar na
 * renda fixa.
 */
export function dietzDenominator(
  startValue: Decimal,
  flows: DatedFlow[],
  month: string,
): Decimal {
  const daysInMonth = new Decimal(Number(lastDayOf(month).slice(8, 10)));

  return flows.reduce((accumulated, flow) => {
    const day = Number(flow.date.slice(8, 10));
    // Fluxo no dia 1 pesa o mês inteiro; no último dia, quase nada. O
    // numerador é `dias − dia`, e não `dias − dia + 1`: dinheiro que chega
    // no último dia não rende naquele mês, do mesmo jeito que o dia do
    // resgate não rende no CDI.
    const weight = daysInMonth.minus(day).dividedBy(daysInMonth);
    return accumulated.plus(flow.amount.times(weight));
  }, startValue);
}

/**
 * ⚠️ LIMIAR PROVISÓRIO — o valor é palpite, o CRITÉRIO não é.
 *
 * ---
 * O CRITÉRIO
 *
 * `denominador / max(V_ini, V_fim)` — o capital MÉDIO exposto no mês sobre o
 * MAIOR que a carteira teve numa das pontas.
 *
 * A razão tem uma leitura direta, e é ela que justifica a forma: para um
 * capital único presente por `d` dias de um mês de `D`, o denominador de
 * Dietz é `V × d/D` e o máximo é `V`, então **a razão É a fração do mês em
 * que o capital ficou exposto**. `0,25` significa "esteve lá menos de um
 * quarto do mês" — cerca de uma semana.
 *
 * ---
 * POR QUE PRECISA EXISTIR, medido em 09/09/2026
 *
 *     vendeu tudo no dia 5   → G 100 / denominador 1.666,67 = 6,00%
 *     vendeu tudo no dia 28  → G 100 / denominador 9.333,33 = 1,07%
 *
 * O MESMO R$ 100 de ganho vira 6,00% ou 1,07% conforme o tempo de
 * exposição. A aritmética está certa nos dois; o que não está é chamar o
 * primeiro de "rentabilidade do mês". E a sensibilidade explode: R$ 50 sobre
 * um denominador de R$ 333 dá 15%, sobre R$ 100 dá 50%.
 *
 * ---
 * O VALOR É PROVISÓRIO, E POR QUÊ
 *
 * `0,25` foi escolhido pelo critério acima (um quarto do mês ≈ uma semana),
 * não por ser redondo — mas **não foi calibrado com carteira real, porque
 * não existe uma**: o banco está vazio desde 20/08/2026. Quando houver
 * histórico, o número muda e a lógica não: o teste de propriedade em
 * `dietz.util.spec.ts` fixa o CRITÉRIO (a razão é a fração do mês exposta) e
 * deriva a fronteira DESTA constante, então recalibrar é trocar o número
 * aqui.
 *
 * O sentido do erro, para quem for calibrar: subir o limiar recusa mais
 * meses (mais silêncio, menos número duvidoso); descer aceita mais (mais
 * número, mais chance de um 6,00% que ninguém sabe ler).
 */
export const MIN_EXPOSURE_RATIO = new Decimal('0.25');

/**
 * A fração do mês em que o capital ficou exposto, entre 0 e ~1.
 *
 * `null` quando não há capital nenhum nas duas pontas — carteira vazia o mês
 * inteiro, em que não há do que a razão ser fração.
 */
export function exposureRatio(
  denominator: Decimal,
  startValue: Decimal,
  endValue: Decimal,
): Decimal | null {
  const peak = Decimal.max(startValue, endValue);
  if (peak.lessThanOrEqualTo(0)) return null;
  return denominator.dividedBy(peak);
}
