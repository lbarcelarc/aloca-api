import { getPreviousMonth } from './previous-month.util';

describe('getPreviousMonth', () => {
  it('retorna o mês anterior dentro do mesmo ano', () => {
    expect(getPreviousMonth(new Date(Date.UTC(2026, 7, 17)))).toEqual({
      year: 2026,
      month: 7,
    });
  });

  it('janeiro retorna dezembro do ano anterior', () => {
    expect(getPreviousMonth(new Date(Date.UTC(2026, 0, 5)))).toEqual({
      year: 2025,
      month: 12,
    });
  });
});
