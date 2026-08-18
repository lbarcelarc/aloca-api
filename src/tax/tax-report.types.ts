import { FixedIncomePaperType } from '../fixed-income/entities/fixed-income-application.entity';

export interface StockModalitySummary {
  totalSold: string;
  grossResult: string;
  isExempt: boolean;
  lossCarriedForward: string;
  taxableGain: string;
  taxDue: string;
  lossCarriedToNextMonth: string;
}

export interface FixedIncomeRedemptionLine {
  applicationId: string;
  paperType: FixedIncomePaperType;
  custodianId: string;
  principal: string;
  applicationDate: string;
  redemptionDate: string;
  grossYield: string;
  iofWithheld: string;
  irWithheld: string;
  netRedemptionValue: string;
}

export interface MonthlyTaxReport {
  year: number;
  month: number;
  referenceMonth: string;

  stocks: {
    swing: StockModalitySummary | null;
    day: StockModalitySummary | null;
  };
  crypto: StockModalitySummary | null;
  fixedIncome: {
    redemptions: FixedIncomeRedemptionLine[];
  };

  /** Soma de taxDue (ações swing + day + cripto) — devido via DARF, ainda não pago. */
  totalTaxDueViaDarf: string;
  /** Soma de irWithheld dos resgates de renda fixa do mês — já retido/pago na fonte. */
  totalIrWithheldAtSource: string;
  /** IOF é tributo distinto de IR — nunca somado aos totais acima. */
  totalIofWithheld: string;
  darfDueDate: string;
}

export interface AnnualClassTotals {
  totalSold: string;
  totalGrossResult: string;
  totalTaxDue: string;
  lossCarriedRemainingEndOfYear: string;
}

export interface AnnualTaxReport {
  year: number;
  stocks: { swing: AnnualClassTotals; day: AnnualClassTotals };
  crypto: AnnualClassTotals;
  fixedIncome: {
    redemptionCount: number;
    totalPrincipalRedeemed: string;
    totalGrossYield: string;
    totalIofWithheld: string;
    totalIrWithheld: string;
    totalNetReceived: string;
  };
  totalTaxDueViaDarf: string;
  totalIrWithheldAtSource: string;
  months: MonthlyTaxReport[];
}
