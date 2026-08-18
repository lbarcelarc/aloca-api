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

  /**
   * Tabela oficial completa (Anexo do Decreto 6.306/2007, conforme fonte
   * Banco do Brasil) — índice 0 = dia 1. Validar os 30 valores de uma vez
   * garante que uma alteração futura na tabela seja pega imediatamente,
   * em vez de só nos casos de borda testados acima.
   */
  const OFFICIAL_IOF_TABLE = [
    96,
    93,
    90,
    86,
    83,
    80,
    76,
    73,
    70,
    66, // dias 1-10
    63,
    60,
    56,
    53,
    50,
    46,
    43,
    40,
    36,
    33, // dias 11-20
    30,
    26,
    23,
    20,
    16,
    13,
    10,
    6,
    3,
    0, // dias 21-30
  ];

  it.each(OFFICIAL_IOF_TABLE.map((rate, index) => [index + 1, rate]))(
    'dia %i da tabela oficial -> %i%%',
    (day, expectedRate) => {
      expect(iofRateForDays(day).toFixed(2)).toBe(
        Number(expectedRate).toFixed(2),
      );
    },
  );
});
