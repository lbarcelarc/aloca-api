import { getPreviousMonth } from './previous-month.util';

describe('getPreviousMonth', () => {
  it('retorna o mês anterior dentro do mesmo ano', () => {
    expect(getPreviousMonth(new Date('2026-08-20T12:00:00Z'))).toEqual({
      year: 2026,
      month: 7,
    });
  });

  it('vira o ano quando o mês atual é janeiro', () => {
    expect(getPreviousMonth(new Date('2026-01-05T12:00:00Z'))).toEqual({
      year: 2025,
      month: 12,
    });
  });

  it('usa UTC, não o fuso local', () => {
    // 1º de março às 00:30 UTC ainda é fevereiro em fusos a oeste; o mês
    // anterior tem que ser fevereiro, não janeiro.
    expect(getPreviousMonth(new Date('2026-03-01T00:30:00Z'))).toEqual({
      year: 2026,
      month: 2,
    });
  });
});
