import { iofRateForDays } from './iof-table.util';

describe('iofRateForDays', () => {
  it('dia 1 -> 96%', () => {
    expect(iofRateForDays(1).toFixed(2)).toBe('96.00');
  });

  it('dia 10 -> 66%', () => {
    expect(iofRateForDays(10).toFixed(2)).toBe('66.00');
  });

  it('dia 29 -> 3%', () => {
    expect(iofRateForDays(29).toFixed(2)).toBe('3.00');
  });

  it('dia 30 -> 0% (isenção total)', () => {
    expect(iofRateForDays(30).toFixed(2)).toBe('0.00');
  });

  it('dias acima de 30 -> 0%', () => {
    expect(iofRateForDays(100).toFixed(2)).toBe('0.00');
  });
});
