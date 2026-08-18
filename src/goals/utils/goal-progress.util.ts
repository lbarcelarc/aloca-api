import Decimal from 'decimal.js';

export interface GoalProgress {
  currentAmount: string;
  remainingAmount: string;
  percentage: string;
  monthsRemaining: number | null;
  requiredMonthlyContribution: string | null;
  overdue: boolean;
}

export interface CalculateProgressInput {
  currentAmount: Decimal;
  targetAmount: Decimal;
  /** YYYY-MM-DD, ou null para meta sem prazo. */
  targetDate: string | null;
  /** YYYY-MM-DD — injetado para o cálculo ser determinístico e testável. */
  today: string;
  /** Meta já atingida não recalcula nada: 100%, sem aporte necessário. */
  achieved: boolean;
}

/**
 * Meses cheios entre duas datas (YYYY-MM-DD), em calendário e não em dias
 * corridos: 18/08 -> 31/12 do ano seguinte são 16 meses. Negativo se `to`
 * já passou.
 */
export function fullMonthsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const months = (ty - fy) * 12 + (tm - fm);
  return td < fd ? months - 1 : months;
}

/**
 * Progresso da meta sem considerar rendimento — divisão simples do faltante
 * pelos meses restantes. Projetar juros aqui daria falsa precisão; quem
 * quiser projeção com rendimento usa o módulo `projection`.
 */
export function calculateGoalProgress(
  input: CalculateProgressInput,
): GoalProgress {
  const { currentAmount, targetAmount, targetDate, today, achieved } = input;

  if (achieved) {
    return {
      currentAmount: currentAmount.toFixed(2),
      remainingAmount: '0.00',
      percentage: '100.00',
      monthsRemaining: null,
      requiredMonthlyContribution: null,
      overdue: false,
    };
  }

  const remaining = Decimal.max(targetAmount.minus(currentAmount), 0);
  const percentage = targetAmount.lessThanOrEqualTo(0)
    ? new Decimal(100)
    : Decimal.min(currentAmount.times(100).dividedBy(targetAmount), 100);

  if (targetDate === null) {
    return {
      currentAmount: currentAmount.toFixed(2),
      remainingAmount: remaining.toFixed(2),
      percentage: percentage.toFixed(2),
      monthsRemaining: null,
      requiredMonthlyContribution: null,
      overdue: false,
    };
  }

  const months = fullMonthsBetween(today, targetDate);
  const overdue = months < 0;
  const monthsRemaining = Math.max(months, 0);

  // months = 0 (prazo dentro do mês corrente) e prazo vencido caem no mesmo
  // divisor 1: o que falta precisa entrar de uma vez. O flag `overdue`
  // é quem separa os dois casos para quem lê.
  const divisor = new Decimal(Math.max(monthsRemaining, 1));

  return {
    currentAmount: currentAmount.toFixed(2),
    remainingAmount: remaining.toFixed(2),
    percentage: percentage.toFixed(2),
    monthsRemaining,
    requiredMonthlyContribution: remaining
      .dividedBy(divisor)
      .toDecimalPlaces(2, Decimal.ROUND_UP)
      .toFixed(2),
    overdue,
  };
}
