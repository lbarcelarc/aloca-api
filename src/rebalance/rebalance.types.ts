import { AssetClass } from '../assets/entities/asset.entity';

export interface RebalanceRecommendation {
  assetClass: AssetClass;
  assetId: string | null;
  assetTicker: string | null;
  targetPercentage: string;
  currentValue: string;
  targetValue: string;
  gap: string;
  suggestedAmount: string;
  /** Preenchido quando não há um ativo específico pra apontar (renda fixa, ou classe sem posição atual). */
  note: string | null;
}

export interface ConcentrationAlert {
  assetClass: AssetClass;
  assetId: string | null;
  assetTicker: string | null;
  targetPercentage: string;
  currentValue: string;
  targetValue: string;
  excessPercentage: string;
}

export interface RebalanceSimulationResult {
  currentTotalPatrimony: string;
  contributionAmount: string;
  newTotalPatrimony: string;
  totalAllocatedTargetPercentage: string;
  unallocatedAmount: string;
  recommendations: RebalanceRecommendation[];
  alerts: ConcentrationAlert[];
}
