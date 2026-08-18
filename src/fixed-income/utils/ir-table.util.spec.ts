import { irRateForDays } from './ir-table.util';

describe('irRateForDays', () => {
  it('180 dias -> 22.5%', () => {
    expect(irRateForDays(180).toFixed(2)).toBe('22.50');
  });

  it('181 dias -> 20%', () => {
    expect(irRateForDays(181).toFixed(2)).toBe('20.00');
  });

  it('360 dias -> 20%', () => {
    expect(irRateForDays(360).toFixed(2)).toBe('20.00');
  });

  it('361 dias -> 17.5%', () => {
    expect(irRateForDays(361).toFixed(2)).toBe('17.50');
  });

  it('720 dias -> 17.5%', () => {
    expect(irRateForDays(720).toFixed(2)).toBe('17.50');
  });

  it('721 dias -> 15%', () => {
    expect(irRateForDays(721).toFixed(2)).toBe('15.00');
  });

  it('800 dias -> 15%', () => {
    expect(irRateForDays(800).toFixed(2)).toBe('15.00');
  });
});
