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
  /**
   * ADITIVO: null quando não há nada a avisar, que é o caso sempre que não
   * existe aplicação indexada ao CDI.
   *
   * Preenchido quando alguma aplicação indexada não pôde ser apurada até
   * hoje — série do Banco Central ainda não publicada na ponta, ou fora do
   * ar. O `totalPatrimony` continua sendo um número real (o apurado até
   * onde a série alcança, nunca zero e nunca estimado), e este campo é o
   * que impede que ele seja lido como definitivo.
   */
  fixedIncomeCoverageWarning: string | null;
  generatedAt: string;
}
