import Decimal from 'decimal.js';
import { calculateGoalProgress, fullMonthsBetween } from './goal-progress.util';

const dec = (v: string) => new Decimal(v);

describe('fullMonthsBetween', () => {
  it('conta meses cheios de calendário, não dias corridos', () => {
    expect(fullMonthsBetween('2026-08-18', '2027-12-31')).toBe(16);
  });

  it('não conta o mês corrente quando o dia-alvo já passou no mês', () => {
    expect(fullMonthsBetween('2026-08-18', '2026-12-10')).toBe(3);
  });

  it('é negativo quando a data-alvo já passou', () => {
    expect(fullMonthsBetween('2026-08-18', '2026-05-01')).toBe(-4);
  });
});

describe('calculateGoalProgress', () => {
  const base = {
    targetAmount: dec('60000.00'),
    today: '2026-08-18',
    achieved: false,
  };

  it('meta sem data-alvo não calcula aporte mensal necessário', () => {
    const progress = calculateGoalProgress({
      ...base,
      currentAmount: dec('24500.00'),
      targetDate: null,
    });

    expect(progress.requiredMonthlyContribution).toBeNull();
    expect(progress.monthsRemaining).toBeNull();
    expect(progress.overdue).toBe(false);
    expect(progress.remainingAmount).toBe('35500.00');
    expect(progress.percentage).toBe('40.83');
  });

  it('meta com data-alvo no futuro divide o faltante pelos meses restantes', () => {
    const progress = calculateGoalProgress({
      ...base,
      currentAmount: dec('24500.00'),
      targetDate: '2027-12-31',
    });

    expect(progress.monthsRemaining).toBe(16);
    // 35500 / 16 = 2218.75
    expect(progress.requiredMonthlyContribution).toBe('2218.75');
    expect(progress.overdue).toBe(false);
  });

  it('data-alvo dentro do mês corrente cobra o faltante integral, sem dividir por zero', () => {
    const progress = calculateGoalProgress({
      ...base,
      currentAmount: dec('50000.00'),
      targetDate: '2026-08-31',
    });

    expect(progress.monthsRemaining).toBe(0);
    expect(progress.requiredMonthlyContribution).toBe('10000.00');
    expect(progress.overdue).toBe(false);
  });

  it('meta com data-alvo vencida e não atingida é marcada como overdue', () => {
    const progress = calculateGoalProgress({
      ...base,
      currentAmount: dec('45000.00'),
      targetDate: '2026-03-31',
    });

    expect(progress.overdue).toBe(true);
    expect(progress.monthsRemaining).toBe(0);
    expect(progress.remainingAmount).toBe('15000.00');
    // Faltante integral: o aporte era para ontem.
    expect(progress.requiredMonthlyContribution).toBe('15000.00');
    expect(progress.percentage).toBe('75.00');
  });

  it('meta atingida devolve 100% e nenhum aporte necessário', () => {
    const progress = calculateGoalProgress({
      ...base,
      currentAmount: dec('61000.00'),
      targetDate: '2027-12-31',
      achieved: true,
    });

    expect(progress.percentage).toBe('100.00');
    expect(progress.remainingAmount).toBe('0.00');
    expect(progress.requiredMonthlyContribution).toBeNull();
    expect(progress.monthsRemaining).toBeNull();
    expect(progress.overdue).toBe(false);
  });

  it('percentual não passa de 100 e faltante não fica negativo', () => {
    const progress = calculateGoalProgress({
      ...base,
      currentAmount: dec('90000.00'),
      targetDate: null,
    });

    expect(progress.percentage).toBe('100.00');
    expect(progress.remainingAmount).toBe('0.00');
  });

  it('arredonda o aporte necessário para cima (faltar centavo não pode zerar a meta)', () => {
    const progress = calculateGoalProgress({
      ...base,
      targetAmount: dec('1000.00'),
      currentAmount: dec('0.00'),
      targetDate: '2026-11-18',
    });

    expect(progress.monthsRemaining).toBe(3);
    // 1000 / 3 = 333.333... -> 333.34
    expect(progress.requiredMonthlyContribution).toBe('333.34');
  });
});
