import Decimal from 'decimal.js';

/**
 * Tabela regressiva de IOF sobre rendimento de renda fixa (Anexo do Decreto
 * 6.306/2007). Índice 0 = dia 1 (96%) até índice 28 = dia 29 (3%). A partir
 * do dia 30, isenção total (0%).
 *
 * Reproduzida de memória a partir da tabela oficial — recomenda-se conferir
 * os valores contra a fonte oficial antes de depender deles em produção.
 */
const IOF_REGRESSIVE_TABLE: number[] = [
  96,
  93,
  90,
  86,
  83,
  80,
  76,
  73,
  70,
  66, // dias 1-10
  63,
  60,
  56,
  53,
  50,
  46,
  43,
  40,
  36,
  33, // dias 11-20
  30,
  26,
  23,
  20,
  16,
  13,
  10,
  6,
  3, // dias 21-29
];

/** Alíquota de IOF (%) aplicável a um resgate com `daysElapsed` dias corridos desde a aplicação. */
export function iofRateForDays(daysElapsed: number): Decimal {
  if (daysElapsed >= 30) return new Decimal(0);
  const index = Math.max(daysElapsed, 1) - 1;
  return new Decimal(IOF_REGRESSIVE_TABLE[index]);
}
