import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { projectCompoundInterest } from './utils/compound-interest.util';
import { ProjectionSimulationResult } from './projection.types';

@Injectable()
export class ProjectionService {
  constructor(private readonly patrimonyService: PatrimonyService) {}

  async simulate(
    userId: number,
    monthlyContribution: Decimal,
    annualReturnRate: Decimal,
    months: number,
  ): Promise<ProjectionSimulationResult> {
    // O ponto de partida da projeção passa a ser o patrimônio A MERCADO,
    // e a composição dele viaja na resposta: projetar juros compostos
    // sobre um número cuja natureza a tela não sabe declarar seria dar
    // precisão a uma premissa desconhecida.
    const patrimony = await this.patrimonyService.getCurrentTotal(userId);
    const initialPatrimony = patrimony.total;

    const { effectiveMonthlyRate, series } = projectCompoundInterest(
      initialPatrimony,
      monthlyContribution,
      annualReturnRate,
      months,
    );

    const final = series[series.length - 1];

    return {
      initialPatrimony: initialPatrimony.toFixed(2),
      initialPatrimonyBasis: patrimony.basis,
      initialPatrimonyComposition: patrimony.composition,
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
}
