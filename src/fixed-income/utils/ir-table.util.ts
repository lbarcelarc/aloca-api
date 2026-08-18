import Decimal from 'decimal.js';

/** Tabela regressiva de IR sobre rendimento de renda fixa, por dias corridos entre aplicação e resgate. */
export function irRateForDays(daysElapsed: number): Decimal {
  if (daysElapsed <= 180) return new Decimal('22.5');
  if (daysElapsed <= 360) return new Decimal('20');
  if (daysElapsed <= 720) return new Decimal('17.5');
  return new Decimal('15');
}
