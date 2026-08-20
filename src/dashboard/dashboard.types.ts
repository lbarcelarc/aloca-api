import { AssetClass } from '../assets/entities/asset.entity';

export interface DashboardCompositionItem {
  assetClass: AssetClass;
  value: string;
  percentage: string;
}

export interface DashboardTaxSummary {
  referenceMonth: string;
  totalTaxDueViaDarf: string;
  totalIrWithheldAtSource: string;
  darfDueDate: string;
}

/**
 * Resposta PLANA, sem o invólucro `data` que o antigo
 * `GET /ai-insights/summary` usava. Lá o aninhamento existia para separar os
 * números do irmão `insight` (texto do LLM); aqui não há irmão, e manter o
 * invólucro seria herdar um formato cuja causa deixou de existir.
 */
export interface DashboardSummary {
  totalPatrimony: string;
  compositionByClass: DashboardCompositionItem[];
  /** null quando a apuração do mês anterior falhou — ver DashboardService. */
  taxLastMonth: DashboardTaxSummary | null;
  generatedAt: string;
}
