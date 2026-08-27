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
}
