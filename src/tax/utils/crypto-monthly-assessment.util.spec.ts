import Decimal from 'decimal.js';
import { computeCryptoMonthlyAssessments } from './crypto-monthly-assessment.util';
import { CryptoSaleEvent } from './crypto-sale-extraction.util';

const dec = (v: string) => new Decimal(v);

const sale = (
  month: string,
  valorVenda: string,
  ganho: string,
): CryptoSaleEvent => ({
  referenceMonth: month,
  valorVenda: dec(valorVenda),
  ganho: dec(ganho),
});

describe('computeCryptoMonthlyAssessments', () => {
  it('mês abaixo de R$35 mil: isento, imposto zero', () => {
    const [result] = computeCryptoMonthlyAssessments([
      sale('2026-01-01', '30000.00', '5000.00'),
    ]);

    expect(result.totalSold.toFixed(2)).toBe('30000.00');
    expect(result.isExempt).toBe(true);
    expect(result.taxableGain.toFixed(2)).toBe('0.00');
    expect(result.taxDue.toFixed(2)).toBe('0.00');
  });

  it('mês acima de R$35 mil: tributa 15% sobre o ganho total do mês', () => {
    const [result] = computeCryptoMonthlyAssessments([
      sale('2026-01-01', '40000.00', '6000.00'),
    ]);

    expect(result.isExempt).toBe(false);
    expect(result.taxableGain.toFixed(2)).toBe('6000.00');
    expect(result.taxDue.toFixed(2)).toBe('900.00'); // 6000 * 0.15
  });

  it('prejuízo em cripto compensa integralmente o ganho do mês seguinte', () => {
    const results = computeCryptoMonthlyAssessments([
      sale('2026-01-01', '40000.00', '-3000.00'), // prejuízo, não isento (>35k)
      sale('2026-02-01', '40000.00', '5000.00'),
    ]);

    const [jan, fev] = results;

    expect(jan.taxDue.toFixed(2)).toBe('0.00');
    expect(jan.lossCarriedToNextMonth.toFixed(2)).toBe('3000.00');

    expect(fev.lossCarriedForward.toFixed(2)).toBe('3000.00');
    expect(fev.taxableGain.toFixed(2)).toBe('2000.00'); // 5000 - 3000
    expect(fev.taxDue.toFixed(2)).toBe('300.00'); // 2000 * 0.15
    expect(fev.lossCarriedToNextMonth.toFixed(2)).toBe('0.00');
  });

  it('prejuízo acumulado permanece intacto em mês isento', () => {
    const results = computeCryptoMonthlyAssessments([
      sale('2026-01-01', '40000.00', '-2000.00'), // prejuízo, não isento
      sale('2026-02-01', '20000.00', '1000.00'), // ganho, mas isento (<=35k)
      sale('2026-03-01', '40000.00', '2000.00'), // ganho, não isento
    ]);

    const [jan, fev, mar] = results;

    expect(jan.lossCarriedToNextMonth.toFixed(2)).toBe('2000.00');

    expect(fev.isExempt).toBe(true);
    expect(fev.taxDue.toFixed(2)).toBe('0.00');
    expect(fev.lossCarriedToNextMonth.toFixed(2)).toBe('2000.00'); // inalterado

    expect(mar.lossCarriedForward.toFixed(2)).toBe('2000.00');
    expect(mar.taxableGain.toFixed(2)).toBe('0.00'); // 2000 - 2000
    expect(mar.taxDue.toFixed(2)).toBe('0.00');
    expect(mar.lossCarriedToNextMonth.toFixed(2)).toBe('0.00');
  });

  it('cripto nunca separa day trade de swing trade — mesma alíquota sempre', () => {
    // mesmo dia de compra e venda (que em ações seria day trade) não muda a apuração
    const [result] = computeCryptoMonthlyAssessments([
      sale('2026-01-01', '40000.00', '10000.00'),
    ]);

    expect(result.taxableGain.toFixed(2)).toBe('10000.00');
    expect(result.taxDue.toFixed(2)).toBe('1500.00'); // sempre 15%, nunca 20%
  });
});
