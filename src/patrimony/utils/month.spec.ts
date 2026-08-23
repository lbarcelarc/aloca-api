import {
  firstDayOf,
  isClosedMonth,
  lastDayOf,
  monthsBetween,
  previousMonthOf,
} from './month.util';

describe('mês de referência e data de corte', () => {
  it('o corte é o último dia do mês, não o primeiro', () => {
    // É a distinção central do snapshot: o valor é o do FIM do mês.
    expect(firstDayOf('2026-03-17')).toBe('2026-03-01');
    expect(lastDayOf('2026-03-01')).toBe('2026-03-31');
  });

  it('acerta fevereiro, inclusive bissexto', () => {
    expect(lastDayOf('2026-02-01')).toBe('2026-02-28');
    expect(lastDayOf('2028-02-01')).toBe('2028-02-29');
  });

  it('o mês fechado anterior vira o default do disparo', () => {
    expect(previousMonthOf(new Date('2026-08-23T12:00:00Z'))).toBe(
      '2026-07-01',
    );
    // Virada de ano.
    expect(previousMonthOf(new Date('2026-01-03T12:00:00Z'))).toBe(
      '2025-12-01',
    );
  });

  it('mês corrente NÃO está fechado', () => {
    const hoje = new Date('2026-08-23T12:00:00Z');
    // Mês em aberto ainda muda, e a linha gravada tem que ser estável.
    expect(isClosedMonth('2026-08-01', hoje)).toBe(false);
    expect(isClosedMonth('2026-07-01', hoje)).toBe(true);
    expect(isClosedMonth('2026-09-01', hoje)).toBe(false);
  });

  it('enumera os meses do intervalo, atravessando o ano', () => {
    expect(monthsBetween('2025-11-15', '2026-02-01')).toEqual([
      '2025-11-01',
      '2025-12-01',
      '2026-01-01',
      '2026-02-01',
    ]);
    expect(monthsBetween('2026-03-01', '2026-03-31')).toEqual(['2026-03-01']);
  });
});
