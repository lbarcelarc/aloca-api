import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { projectCompoundInterest } from './utils/compound-interest.util';
import { runMonteCarlo } from './utils/monte-carlo.util';
import {
  MonteCarloSimulationResult,
  ProjectionSimulationResult,
} from './projection.types';

const DEFAULT_SCENARIOS = 1000;

@Injectable()
export class ProjectionService {
  constructor(private readonly patrimonyService: PatrimonyService) {}

  async simulate(
    userId: string,
    monthlyContribution: Decimal,
    annualReturnRate: Decimal,
    months: number,
  ): Promise<ProjectionSimulationResult> {
    const initialPatrimony =
      await this.patrimonyService.getCurrentTotal(userId);

    const { effectiveMonthlyRate, series } = projectCompoundInterest(
      initialPatrimony,
      monthlyContribution,
      annualReturnRate,
      months,
    );

    const final = series[series.length - 1];

    return {
      initialPatrimony: initialPatrimony.toFixed(2),
      monthlyContribution: monthlyContribution.toFixed(2),
      annualReturnRate: annualReturnRate.toFixed(2),
      effectiveMonthlyRate: effectiveMonthlyRate.toFixed(6),
      months,
      series: series.map((p) => ({
        month: p.month,
        totalPatrimony: p.totalPatrimony.toFixed(2),
        contributedAccumulated: p.contributedAccumulated.toFixed(2),
        yieldAccumulated: p.yieldAccumulated.toFixed(2),
      })),
      finalTotalPatrimony: final.totalPatrimony.toFixed(2),
      finalContributedAccumulated: final.contributedAccumulated.toFixed(2),
      finalYieldAccumulated: final.yieldAccumulated.toFixed(2),
    };
  }

  async simulateMonteCarlo(
    userId: string,
    monthlyContribution: Decimal,
    expectedReturnRate: Decimal,
    volatility: Decimal,
    months: number,
    scenarios: number = DEFAULT_SCENARIOS,
    seed: number = Math.floor(Math.random() * 0xffffffff),
  ): Promise<MonteCarloSimulationResult> {
    const initialPatrimony =
      await this.patrimonyService.getCurrentTotal(userId);

    const { monthlyMeanLogReturn, monthlyVolatility, series } = runMonteCarlo({
      initialPatrimony: initialPatrimony.toNumber(),
      monthlyContribution: monthlyContribution.toNumber(),
      annualReturnRate: expectedReturnRate.toNumber(),
      annualVolatility: volatility.toNumber(),
      months,
      scenarios,
      seed,
    });

    const final = series[series.length - 1];

    return {
      initialPatrimony: initialPatrimony.toFixed(2),
      monthlyContribution: monthlyContribution.toFixed(2),
      expectedReturnRate: expectedReturnRate.toFixed(2),
      volatility: volatility.toFixed(2),
      assumptions: {
        distribution: 'log-normal',
        monthlyMeanLogReturn: monthlyMeanLogReturn.toFixed(6),
        monthlyVolatility: monthlyVolatility.toFixed(6),
        scenarios,
        seed,
        note:
          'Retorno esperado e volatilidade são inputs manuais nesta fase — não há histórico ' +
          'suficiente para estimá-los automaticamente (ponto de evolução futura). A mediana ' +
          '(p50) de cada mês reflete exatamente a taxa anual informada, composta mês a mês; ' +
          'a média aritmética das trajetórias fica um pouco acima disso, efeito esperado da ' +
          'distribuição log-normal usada para garantir que o patrimônio nunca fique negativo.',
      },
      months,
      series: series.map((p) => ({
        month: p.month,
        p10: p.p10.toFixed(2),
        p50: p.p50.toFixed(2),
        p90: p.p90.toFixed(2),
      })),
      final: {
        p10: final.p10.toFixed(2),
        p50: final.p50.toFixed(2),
        p90: final.p90.toFixed(2),
      },
    };
  }
}
