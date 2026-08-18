import { createSeededRandom, sampleStandardNormal } from './seeded-random.util';

export interface MonteCarloMonthPoint {
  month: number;
  p10: number;
  p50: number;
  p90: number;
}

export interface MonteCarloResult {
  monthlyMeanLogReturn: number;
  monthlyVolatility: number;
  series: MonteCarloMonthPoint[];
}

export interface MonteCarloInput {
  initialPatrimony: number;
  monthlyContribution: number;
  /** % ao ano, ex: 8 = 8% */
  annualReturnRate: number;
  /** % ao ano, ex: 15 = 15% */
  annualVolatility: number;
  months: number;
  scenarios: number;
  seed: number;
}

/**
 * Monte Carlo com retorno mensal log-normal: ln(1 + retornoMensal) ~
 * Normal(monthlyMeanLogReturn, monthlyVolatility²). Isso garante que o
 * patrimônio simulado nunca fica negativo (diferente de aplicar uma Normal
 * direto sobre o retorno simples) e é o padrão em projeção financeira
 * (base do Geometric Brownian Motion).
 *
 * monthlyMeanLogReturn = ln(1 + taxaAnual) / 12, SEM a correção de
 * convexidade (-σ²/2) — por construção, a MEDIANA (p50) de cada mês reflete
 * exatamente a taxa anual informada composta mês a mês. A MÉDIA aritmética
 * das trajetórias fica um pouco acima disso, efeito esperado da assimetria
 * da log-normal — documentado na resposta da API, não é bug.
 *
 * Usa number nativo (não Decimal.js) deliberadamente: são até 5000
 * cenários × centenas de meses de exp/log/multiplicação, e é uma projeção
 * estatística aproximada por natureza, não um cálculo de ledger exato.
 */
export function runMonteCarlo(input: MonteCarloInput): MonteCarloResult {
  const monthlyMeanLogReturn = Math.log(1 + input.annualReturnRate / 100) / 12;
  const monthlyVolatility = input.annualVolatility / 100 / Math.sqrt(12);

  const random = createSeededRandom(input.seed);

  // perMonthValues[m] = valor de patrimônio de cada cenário no mês m (0..months)
  const perMonthValues: number[][] = Array.from(
    { length: input.months + 1 },
    () => new Array<number>(input.scenarios),
  );

  for (let s = 0; s < input.scenarios; s++) {
    let balance = input.initialPatrimony;
    perMonthValues[0][s] = balance;

    for (let m = 1; m <= input.months; m++) {
      const z = sampleStandardNormal(random);
      const monthlyLogReturn = monthlyMeanLogReturn + monthlyVolatility * z;
      const growthFactor = Math.exp(monthlyLogReturn);
      balance = balance * growthFactor + input.monthlyContribution;
      perMonthValues[m][s] = balance;
    }
  }

  const series: MonteCarloMonthPoint[] = perMonthValues.map((values, month) => {
    const sorted = [...values].sort((a, b) => a - b);
    return {
      month,
      p10: percentile(sorted, 10),
      p50: percentile(sorted, 50),
      p90: percentile(sorted, 90),
    };
  });

  return { monthlyMeanLogReturn, monthlyVolatility, series };
}

/** Percentil por interpolação linear entre os postos mais próximos (método "linear", igual numpy default). */
export function percentile(sortedValues: number[], p: number): number {
  const n = sortedValues.length;
  if (n === 1) return sortedValues[0];

  const rank = (p / 100) * (n - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  if (lower === upper) return sortedValues[lower];

  const weight = rank - lower;
  return sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight;
}
