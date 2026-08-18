/**
 * PRNG determinístico (mulberry32, domínio público) — permite seed fixa em
 * testes para resultados 100% reprodutíveis. `Math.random()` não é seedável,
 * por isso não serve para o motor de Monte Carlo.
 */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Amostra de uma normal-padrão N(0,1) via transformação de Box-Muller,
 * consumindo dois uniformes de `random` a cada chamada.
 */
export function sampleStandardNormal(random: () => number): number {
  let u1 = random();
  // evita ln(0): random() pode retornar 0
  while (u1 <= 0) u1 = random();
  const u2 = random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
