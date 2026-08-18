import { percentile, runMonteCarlo } from './monte-carlo.util';

describe('percentile', () => {
  it('percentil 50 de uma lista ímpar é o valor do meio', () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
  });

  it('percentil 50 de uma lista par interpola entre os dois do meio', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
  });

  it('percentil 0 e 100 retornam os extremos', () => {
    const values = [10, 20, 30, 40, 50];
    expect(percentile(values, 0)).toBe(10);
    expect(percentile(values, 100)).toBe(50);
  });

  it('lista com um único valor retorna esse valor pra qualquer percentil', () => {
    expect(percentile([42], 10)).toBe(42);
    expect(percentile([42], 90)).toBe(42);
  });
});

describe('runMonteCarlo', () => {
  it('mesma seed produz EXATAMENTE os mesmos percentis (determinístico, sem flakiness)', () => {
    const input = {
      initialPatrimony: 10000,
      monthlyContribution: 500,
      annualReturnRate: 8,
      annualVolatility: 15,
      months: 12,
      scenarios: 200,
      seed: 42,
    };

    const result1 = runMonteCarlo(input);
    const result2 = runMonteCarlo(input);

    expect(result1.series).toEqual(result2.series);
  });

  it('seeds diferentes produzem séries diferentes', () => {
    const base = {
      initialPatrimony: 10000,
      monthlyContribution: 500,
      annualReturnRate: 8,
      annualVolatility: 15,
      months: 12,
      scenarios: 200,
    };

    const result1 = runMonteCarlo({ ...base, seed: 1 });
    const result2 = runMonteCarlo({ ...base, seed: 2 });

    expect(result1.series[12].p50).not.toBe(result2.series[12].p50);
  });

  it('mês 0 reflete o patrimônio inicial em todos os percentis (nenhum tempo passou)', () => {
    const result = runMonteCarlo({
      initialPatrimony: 10000,
      monthlyContribution: 500,
      annualReturnRate: 8,
      annualVolatility: 15,
      months: 6,
      scenarios: 100,
      seed: 7,
    });

    const month0 = result.series[0];
    expect(month0.p10).toBe(10000);
    expect(month0.p50).toBe(10000);
    expect(month0.p90).toBe(10000);
  });

  it('p10 <= p50 <= p90 em todo mês da série', () => {
    const result = runMonteCarlo({
      initialPatrimony: 5000,
      monthlyContribution: 200,
      annualReturnRate: 10,
      annualVolatility: 20,
      months: 24,
      scenarios: 500,
      seed: 123,
    });

    for (const point of result.series) {
      expect(point.p10).toBeLessThanOrEqual(point.p50);
      expect(point.p50).toBeLessThanOrEqual(point.p90);
    }
  });

  it('com volatilidade zero, todos os cenários convergem para o mesmo valor (p10=p50=p90)', () => {
    const result = runMonteCarlo({
      initialPatrimony: 1000,
      monthlyContribution: 0,
      annualReturnRate: 12,
      annualVolatility: 0,
      months: 12,
      scenarios: 50,
      seed: 55,
    });

    const final = result.series[12];
    expect(final.p10).toBeCloseTo(final.p50, 6);
    expect(final.p50).toBeCloseTo(final.p90, 6);
    // mediana bate com o crescimento composto determinístico de 12% a.a.
    expect(final.p50).toBeCloseTo(1120, 0);
  });

  it('patrimônio nunca fica negativo mesmo com volatilidade alta (garantia da log-normal)', () => {
    const result = runMonteCarlo({
      initialPatrimony: 1000,
      monthlyContribution: 0,
      annualReturnRate: -5,
      annualVolatility: 80, // volatilidade bem alta
      months: 60,
      scenarios: 1000,
      seed: 999,
    });

    for (const point of result.series) {
      expect(point.p10).toBeGreaterThan(0);
    }
  });

  it('expõe monthlyMeanLogReturn e monthlyVolatility derivados dos inputs anuais', () => {
    const result = runMonteCarlo({
      initialPatrimony: 1000,
      monthlyContribution: 0,
      annualReturnRate: 12,
      annualVolatility: 15,
      months: 1,
      scenarios: 10,
      seed: 1,
    });

    expect(result.monthlyMeanLogReturn).toBeCloseTo(Math.log(1.12) / 12, 10);
    expect(result.monthlyVolatility).toBeCloseTo(0.15 / Math.sqrt(12), 10);
  });
});
