import Decimal from 'decimal.js';
import { computeRebalance } from './rebalance-calculator.util';

const dec = (v: string) => new Decimal(v);

const bucket = (id: string, percentage: string, currentValue: string) => ({
  targetId: id,
  targetPercentage: dec(percentage),
  currentValue: dec(currentValue),
});

describe('computeRebalance', () => {
  it('aporte que corrige um ativo abaixo da meta', () => {
    // patrimônio 10000, meta única 50% (ACAO), atual 4000 -> alvo com aporte de 1000 é (10000+1000)*0.5=5500, gap=1500
    const result = computeRebalance(
      dec('10000.00'),
      dec('1000.00'),
      dec('50.00'),
      [bucket('t1', '50.00', '4000.00')],
    );

    expect(result.newTotalPatrimony.toFixed(2)).toBe('11000.00');
    const [b1] = result.buckets;
    expect(b1.targetValue.toFixed(2)).toBe('5500.00');
    expect(b1.gap.toFixed(2)).toBe('1500.00');
    // meta soma 50% -> só metade do aporte (500) é alocável; gap (1500) > alocável ->
    // caso C, mas com um único bucket recebe o alocável inteiro
    expect(b1.suggestedAmount.toFixed(2)).toBe('500.00');
  });

  it('aporte insuficiente para zerar todos os gaps: distribui proporcional ao TAMANHO DO GAP', () => {
    // dois buckets com gaps de 3000 e 1000 (soma 4000); aporte alocável menor que isso
    const result = computeRebalance(
      dec('10000.00'),
      dec('2000.00'), // 100% alocado -> alocável = 2000
      dec('50.00'),
      [bucket('t1', '50.00', '2000.00'), bucket('t2', '50.00', '5000.00')],
    );

    // newTotal = 12000; alvo t1 = 6000 (gap 4000); alvo t2 = 6000 (gap 1000)
    const b1 = result.buckets.find((b) => b.targetId === 't1')!;
    const b2 = result.buckets.find((b) => b.targetId === 't2')!;
    expect(b1.gap.toFixed(2)).toBe('4000.00');
    expect(b2.gap.toFixed(2)).toBe('1000.00');

    // soma dos gaps = 4000 + 1000 = 5000
    // proporcional: t1 recebe 2000 * 4000/5000 = 1600; t2 recebe 2000*1000/5000=400
    expect(b1.suggestedAmount.toFixed(2)).toBe('1600.00');
    expect(b2.suggestedAmount.toFixed(2)).toBe('400.00');
    // soma das sugestões == alocável (nada sobra, nada falta)
    expect(b1.suggestedAmount.plus(b2.suggestedAmount).toFixed(2)).toBe(
      '2000.00',
    );
  });

  it('carteira já perfeitamente alocada: aporte distribuído proporcional a cada peso-alvo', () => {
    // dois buckets 60/40, ambos já exatamente na proporção -> gap 0 em ambos
    const result = computeRebalance(
      dec('10000.00'),
      dec('1000.00'),
      dec('50.00'),
      [bucket('t1', '60.00', '6000.00'), bucket('t2', '40.00', '4000.00')],
    );
    // newTotal = 11000; alvo t1=6600 (gap 600); alvo t2=4400 (gap 400)...

    const b1 = result.buckets.find((b) => b.targetId === 't1')!;
    const b2 = result.buckets.find((b) => b.targetId === 't2')!;

    // proporcional ao peso-alvo (60/40) já que soma dos gaps cabe no aporte
    expect(b1.suggestedAmount.toFixed(2)).toBe('600.00');
    expect(b2.suggestedAmount.toFixed(2)).toBe('400.00');
  });

  it('carteira exatamente no alvo e aporte sobra tudo: distribui 100% proporcional ao peso-alvo', () => {
    // valores atuais já exatamente proporcionais ao NOVO total (gap 0 em ambos)
    const result = computeRebalance(
      dec('9000.00'),
      dec('1000.00'),
      dec('50.00'),
      [bucket('t1', '60.00', '6000.00'), bucket('t2', '40.00', '4000.00')],
    );
    // newTotal = 10000; alvo t1=6000 (gap 0); alvo t2=4000 (gap 0)
    const b1 = result.buckets.find((b) => b.targetId === 't1')!;
    const b2 = result.buckets.find((b) => b.targetId === 't2')!;
    expect(b1.gap.toFixed(2)).toBe('0.00');
    expect(b2.gap.toFixed(2)).toBe('0.00');

    expect(b1.suggestedAmount.toFixed(2)).toBe('600.00'); // 1000 * 60%
    expect(b2.suggestedAmount.toFixed(2)).toBe('400.00'); // 1000 * 40%
  });

  it('ativo 60% acima da meta gera alerta de concentração e não recebe sugestão', () => {
    // meta 20% sobre newTotal; posição já em 160% do alvo (60% acima)
    const result = computeRebalance(
      dec('8000.00'),
      dec('2000.00'),
      dec('50.00'), // threshold 50%
      [
        bucket('over', '20.00', '3200.00'), // alvo = (10000)*0.2 = 2000; atual 3200 = 60% acima
        bucket('under', '80.00', '4800.00'), // alvo = 8000; atual 4800; gap positivo
      ],
    );

    const over = result.buckets.find((b) => b.targetId === 'over')!;
    const under = result.buckets.find((b) => b.targetId === 'under')!;

    expect(over.gap.lessThan(0)).toBe(true);
    expect(over.isConcentrationAlert).toBe(true);
    expect(over.excessPercentage!.toFixed(2)).toBe('60.00');
    expect(over.suggestedAmount.toFixed(2)).toBe('0.00');

    expect(under.suggestedAmount.greaterThan(0)).toBe(true);
  });

  it('acima do alvo mas abaixo do threshold não gera alerta', () => {
    const result = computeRebalance(
      dec('10000.00'),
      dec('0.00'),
      dec('50.00'),
      [bucket('t1', '50.00', '5500.00')], // alvo 5000, atual 5500 = 10% acima, abaixo do threshold de 50%
    );

    const [b1] = result.buckets;
    expect(b1.gap.lessThan(0)).toBe(true);
    expect(b1.isConcentrationAlert).toBe(false);
    expect(b1.excessPercentage).toBeNull();
    expect(b1.suggestedAmount.toFixed(2)).toBe('0.00');
  });

  it('soma das metas menor que 100%: unallocatedAmount reflete a parcela fora do escopo', () => {
    const result = computeRebalance(
      dec('10000.00'),
      dec('1000.00'),
      dec('50.00'),
      [bucket('t1', '70.00', '7000.00')], // só 70% alocado
    );

    expect(result.totalAllocatedTargetPercentage.toFixed(2)).toBe('70.00');
    // alocável = 1000*0.7 = 700; não-alocado = 300
    expect(result.unallocatedAmount.toFixed(2)).toBe('300.00');
  });

  it('lista de metas vazia não quebra e não sugere nada', () => {
    const result = computeRebalance(
      dec('10000.00'),
      dec('1000.00'),
      dec('50.00'),
      [],
    );
    expect(result.buckets).toEqual([]);
    expect(result.unallocatedAmount.toFixed(2)).toBe('1000.00');
  });
});
