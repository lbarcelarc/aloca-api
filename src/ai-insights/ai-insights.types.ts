export interface AiInsightsCompositionItem {
  assetClass: string;
  value: string;
  percentage: string;
}

export interface AiInsightsRebalanceRecommendation {
  assetClass: string;
  assetTicker: string | null;
  suggestedAmount: string;
}

export interface AiInsightsConcentrationAlert {
  assetClass: string;
  assetTicker: string | null;
  excessPercentage: string;
}

export interface AiInsightsTaxSummary {
  referenceMonth: string;
  totalTaxDueViaDarf: string;
  totalIrWithheldAtSource: string;
  darfDueDate: string;
}

export interface AiInsightsData {
  totalPatrimony: string;
  compositionByClass: AiInsightsCompositionItem[];
  rebalance: {
    hasTargets: boolean;
    recommendations: AiInsightsRebalanceRecommendation[];
    alerts: AiInsightsConcentrationAlert[];
  };
  taxLastMonth: AiInsightsTaxSummary | null;
}

export interface AiInsightsSummaryResult {
  data: AiInsightsData;
  /** null quando a chamada ao LLM falha — os dados brutos ainda são retornados. */
  insight: string | null;
  generatedAt: string;
}
