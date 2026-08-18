import { calculateDarfDueDate } from './darf-due-date.util';

describe('calculateDarfDueDate', () => {
  it('recua de sábado para sexta-feira', () => {
    // competência Jan/2026 -> mês seguinte Fev/2026, último dia 28 (sábado)
    expect(calculateDarfDueDate('2026-01-01')).toBe('2026-02-27');
  });

  it('mantém o último dia útil quando ele já é dia de semana', () => {
    // competência Fev/2026 -> mês seguinte Mar/2026, último dia 31 (terça)
    expect(calculateDarfDueDate('2026-02-01')).toBe('2026-03-31');
  });

  it('recua dois dias quando o mês termina num domingo', () => {
    // competência Abr/2026 -> mês seguinte Mai/2026, último dia 31 (domingo) -> 29 (sexta)
    expect(calculateDarfDueDate('2026-04-01')).toBe('2026-05-29');
  });

  it('atravessa o ano corretamente (competência dezembro)', () => {
    // competência Dez/2026 -> mês seguinte Jan/2027, último dia 31 (domingo) -> 29 (sexta)
    expect(calculateDarfDueDate('2026-12-01')).toBe('2027-01-29');
  });
});
