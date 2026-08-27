import { toSpentMap } from './spent.util';

describe('toSpentMap', () => {
  it('converte linhas cruas em Decimal por categoria', () => {
    const map = toSpentMap([
      { categoryId: 1002, spent: '150.50' },
      { categoryId: 1019, spent: '10.00' },
    ]);

    expect(map.get(1002)?.toFixed(2)).toBe('150.50');
    expect(map.get(1019)?.toFixed(2)).toBe('10.00');
  });

  it('trata spent nulo como zero', () => {
    const map = toSpentMap([{ categoryId: 1002, spent: null }]);
    expect(map.get(1002)?.toFixed(2)).toBe('0.00');
  });

  it('retorna mapa vazio para lista vazia', () => {
    const map = toSpentMap([]);
    expect(map.size).toBe(0);
  });
});
