import { PatrimonyComposition } from '../patrimony/patrimony.service';
export interface ProjectionSeriesPoint {
  month: number;
  totalPatrimony: string;
  contributedAccumulated: string;
  yieldAccumulated: string;
}

export interface ProjectionSimulationResult {
  initialPatrimony: string;
  /** ADITIVOS: de que é feito o ponto de partida — ver PatrimonyComposition. */
  initialPatrimonyBasis: 'COST' | 'MARKET';
  initialPatrimonyComposition: PatrimonyComposition;
  monthlyContribution: string;
  annualReturnRate: string;
  effectiveMonthlyRate: string;
  months: number;
  series: ProjectionSeriesPoint[];
  finalTotalPatrimony: string;
  finalContributedAccumulated: string;
  finalYieldAccumulated: string;
}
