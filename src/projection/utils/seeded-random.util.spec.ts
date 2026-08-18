import { createSeededRandom, sampleStandardNormal } from './seeded-random.util';

describe('createSeededRandom', () => {
  it('mesma seed produz exatamente a mesma sequência', () => {
    const rng1 = createSeededRandom(42);
    const rng2 = createSeededRandom(42);

    const seq1 = Array.from({ length: 10 }, () => rng1());
    const seq2 = Array.from({ length: 10 }, () => rng2());

    expect(seq1).toEqual(seq2);
  });

  it('seeds diferentes produzem sequências diferentes', () => {
    const rng1 = createSeededRandom(1);
    const rng2 = createSeededRandom(2);

    expect(rng1()).not.toBe(rng2());
  });

  it('produz valores sempre em [0, 1)', () => {
    const rng = createSeededRandom(123);
    for (let i = 0; i < 1000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('sampleStandardNormal', () => {
  it('com seed fixa, gera a mesma sequência de amostras', () => {
    const rng1 = createSeededRandom(7);
    const rng2 = createSeededRandom(7);

    const samples1 = Array.from({ length: 5 }, () =>
      sampleStandardNormal(rng1),
    );
    const samples2 = Array.from({ length: 5 }, () =>
      sampleStandardNormal(rng2),
    );

    expect(samples1).toEqual(samples2);
  });

  it('média e desvio padrão de uma amostra grande ficam próximos de 0 e 1', () => {
    const rng = createSeededRandom(999);
    const n = 20000;
    const samples = Array.from({ length: n }, () => sampleStandardNormal(rng));

    const mean = samples.reduce((a, b) => a + b, 0) / n;
    const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
    const stdDev = Math.sqrt(variance);

    expect(mean).toBeCloseTo(0, 1);
    expect(stdDev).toBeCloseTo(1, 1);
  });
});
