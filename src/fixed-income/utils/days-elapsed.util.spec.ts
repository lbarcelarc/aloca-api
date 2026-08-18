import { daysElapsed } from './days-elapsed.util';

describe('daysElapsed', () => {
  it('conta dias corridos dentro do mesmo mês', () => {
    expect(daysElapsed('2026-01-01', '2026-01-11')).toBe(10);
  });

  it('conta dias corridos atravessando meses', () => {
    expect(daysElapsed('2026-01-01', '2026-02-01')).toBe(31);
  });

  it('conta dias corridos atravessando ano bissexto', () => {
    expect(daysElapsed('2028-02-28', '2028-03-01')).toBe(2); // 2028 é bissexto
  });

  it('conta dias corridos em intervalo longo (~800 dias)', () => {
    expect(daysElapsed('2024-01-01', '2026-03-11')).toBe(800);
  });
});
