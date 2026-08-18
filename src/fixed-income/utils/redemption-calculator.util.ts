import Decimal from 'decimal.js';
import { FixedIncomePaperType } from '../entities/fixed-income-application.entity';
import { daysElapsed as calculateDaysElapsed } from './days-elapsed.util';
import { iofRateForDays } from './iof-table.util';
import { irRateForDays } from './ir-table.util';

export interface RedemptionInput {
  paperType: FixedIncomePaperType;
  principal: Decimal;
  /** Taxa efetiva anualizada, em % ao ano (ex: 13.65 = 13.65% a.a.). */
  contractedRate: Decimal;
  applicationDate: string;
  redemptionDate: string;
}

export interface RedemptionResult {
  daysElapsed: number;
  grossYield: Decimal;
  grossValue: Decimal;
  iofRate: Decimal;
  iofWithheld: Decimal;
  irRate: Decimal;
  irWithheld: Decimal;
  netValue: Decimal;
}

const DAYS_IN_YEAR = new Decimal(365);
const TAX_EXEMPT_PAPER_TYPES = [
  FixedIncomePaperType.LCI,
  FixedIncomePaperType.LCA,
];

/**
 * Calcula o resgate de uma aplicação de renda fixa: rendimento bruto por
 * juros compostos (dias corridos/365) -> IOF regressivo (só CDB, só dentro
 * de 30 dias) -> base do IR (rendimento já líquido de IOF) -> IR pela
 * tabela regressiva -> valor líquido final. LCI/LCA são isentas de IOF e IR.
 */
export function calculateRedemption(input: RedemptionInput): RedemptionResult {
  const days = calculateDaysElapsed(
    input.applicationDate,
    input.redemptionDate,
  );

  const growthFactor = new Decimal(1)
    .plus(input.contractedRate.dividedBy(100))
    .pow(new Decimal(days).dividedBy(DAYS_IN_YEAR));
  const grossYield = input.principal.times(growthFactor.minus(1));
  const grossValue = input.principal.plus(grossYield);

  if (TAX_EXEMPT_PAPER_TYPES.includes(input.paperType)) {
    return {
      daysElapsed: days,
      grossYield,
      grossValue,
      iofRate: new Decimal(0),
      iofWithheld: new Decimal(0),
      irRate: new Decimal(0),
      irWithheld: new Decimal(0),
      netValue: grossValue,
    };
  }

  const iofRate = iofRateForDays(days);
  const iofWithheld = grossYield.times(iofRate).dividedBy(100);

  const yieldNetOfIof = grossYield.minus(iofWithheld);

  const irRate = irRateForDays(days);
  const irWithheld = yieldNetOfIof.times(irRate).dividedBy(100);

  const netValue = grossValue.minus(iofWithheld).minus(irWithheld);

  return {
    daysElapsed: days,
    grossYield,
    grossValue,
    iofRate,
    iofWithheld,
    irRate,
    irWithheld,
    netValue,
  };
}
