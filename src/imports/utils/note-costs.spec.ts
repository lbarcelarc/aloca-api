import Decimal from 'decimal.js';
import { allocateByValue, noteKey } from './note-costs.util';

describe('rateio do custo da nota', () => {
  const d = (v: string) => new Decimal(v);

  it('divide proporcionalmente ao valor financeiro', () => {
    // Nota de 30,00 sobre negócios de 1.000 e 2.000.
    const parts = allocateByValue(d('30.00'), [d('1000'), d('2000')]);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['10.00', '20.00']);
  });

  it('a soma das partes é EXATAMENTE o total da nota', () => {
    // 10,00 entre três negócios iguais não divide redondo: 3,33 + 3,33 +
    // 3,34. Sobra ou falta de centavo aqui vira base de cálculo de IR
    // errada.
    const parts = allocateByValue(d('10.00'), [d('100'), d('100'), d('100')]);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['3.33', '3.33', '3.34']);
    const sum = parts.reduce((acc, p) => acc.plus(p), new Decimal(0));
    expect(sum.toFixed(2)).toBe('10.00');
  });

  it('o resíduo vai para o último, como em splitInstallments', () => {
    const parts = allocateByValue(d('9.90'), [d('3490'), d('245.70')]);
    const sum = parts.reduce((acc, p) => acc.plus(p), new Decimal(0));
    expect(sum.toFixed(2)).toBe('9.90');
    // 9,90 × 3490/3735,70 = 9,2490 -> 9,24 (ROUND_DOWN), e o resíduo de
    // 0,66 fecha a nota no último.
    expect(parts[0].toFixed(2)).toBe('9.24');
    expect(parts[1].toFixed(2)).toBe('0.66');
  });

  it('negócio único fica com a nota inteira', () => {
    expect(allocateByValue(d('9.90'), [d('3490')])[0].toFixed(2)).toBe('9.90');
  });

  it('não divide por zero quando o volume é zero', () => {
    const parts = allocateByValue(d('9.00'), [d('0'), d('0')]);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['4.50', '4.50']);
  });

  it('a nota é identificada por dia E corretora, ignorando caixa', () => {
    expect(noteKey('2026-01-05', 'XP Investimentos')).toBe(
      noteKey('2026-01-05', 'xp investimentos '),
    );
  });
});
