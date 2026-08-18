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

export interface MonteCarloSeriesPoint {
  month: number;
  p10: string;
  p50: string;
  p90: string;
}

export interface MonteCarloAssumptions {
  distribution: 'log-normal';
  monthlyMeanLogReturn: string;
  monthlyVolatility: string;
  scenarios: number;
  seed: number;
  note: string;
}

export interface MonteCarloSimulationResult {
  initialPatrimony: string;
  monthlyContribution: string;
  expectedReturnRate: string;
  volatility: string;
  assumptions: MonteCarloAssumptions;
  months: number;
  series: MonteCarloSeriesPoint[];
  final: { p10: string; p50: string; p90: string };
}
