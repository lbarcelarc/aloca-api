export interface ProjectionSeriesPoint {
  month: number;
  totalPatrimony: string;
  contributedAccumulated: string;
  yieldAccumulated: string;
}

export interface ProjectionSimulationResult {
  initialPatrimony: string;
  monthlyContribution: string;
  annualReturnRate: string;
  effectiveMonthlyRate: string;
  months: number;
  series: ProjectionSeriesPoint[];
  finalTotalPatrimony: string;
  finalContributedAccumulated: string;
  finalYieldAccumulated: string;
}
