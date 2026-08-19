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
  /**
   * Ausente quando o texto não foi pedido (includeInsight != 'true'), que é
   * o default. Presente e null quando foi pedido mas a chamada ao LLM
   * falhou — os dados brutos ainda são retornados. A distinção importa: o
   * front precisa saber se não há texto porque ninguém pediu ou porque o
   * provedor caiu.
   */
  insight?: string | null;
  generatedAt: string;
}
