import { addMonths, normalizeToFirstOfMonth } from './date.util';

describe('addMonths', () => {
  it('soma meses dentro do mesmo ano', () => {
    expect(addMonths('2026-01-15', 2)).toBe('2026-03-15');
  });

  it('vira o ano corretamente', () => {
    expect(addMonths('2026-11-10', 3)).toBe('2027-02-10');
  });

  it('clampa dia 31 para fevereiro (ano não bissexto)', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('clampa dia 31 para fevereiro (ano bissexto)', () => {
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
  });

  it('soma 0 meses retorna a mesma data', () => {
    expect(addMonths('2026-05-20', 0)).toBe('2026-05-20');
  });

  it('clampa dia 30 para fevereiro', () => {
    expect(addMonths('2026-03-30', -1)).toBe('2026-02-28');
  });
});

describe('normalizeToFirstOfMonth', () => {
  it('normaliza qualquer dia para o dia 1 do mesmo mês', () => {
    expect(normalizeToFirstOfMonth('2026-08-17')).toBe('2026-08-01');
  });

  it('mantém já normalizado', () => {
    expect(normalizeToFirstOfMonth('2026-01-01')).toBe('2026-01-01');
  });
});
