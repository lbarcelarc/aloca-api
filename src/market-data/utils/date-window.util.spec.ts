import { addDays, isWeekend, weekendOnlyGap } from './date-window.util';

describe('addDays', () => {
  it('atravessa virada de mês e de ano', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('acerta 29 de fevereiro em ano bissexto', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('isWeekend', () => {
  it('reconhece sábado e domingo', () => {
    expect(isWeekend('2026-08-22')).toBe(true);
    expect(isWeekend('2026-08-23')).toBe(true);
    expect(isWeekend('2026-08-24')).toBe(false);
  });
});

describe('weekendOnlyGap', () => {
  it('é completo quando a cobertura já alcança a data', () => {
    expect(weekendOnlyGap('2026-08-25', '2026-08-25')).toBe(true);
    expect(weekendOnlyGap('2026-08-26', '2026-08-25')).toBe(true);
  });

  it('sexta cobrindo até domingo é completo — não falta pregão nenhum', () => {
    expect(weekendOnlyGap('2026-08-21', '2026-08-23')).toBe(true);
  });

  it('sexta cobrindo até segunda é INCOMPLETO', () => {
    expect(weekendOnlyGap('2026-08-21', '2026-08-24')).toBe(false);
  });

  it('um único dia útil faltando já derruba a completude', () => {
    // É o caso do dia a dia: a taxa de ontem ainda não foi publicada.
    expect(weekendOnlyGap('2026-08-24', '2026-08-25')).toBe(false);
  });
});
