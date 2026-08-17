import { toSpentMap } from './spent.util';

describe('toSpentMap', () => {
  it('converte linhas cruas em Decimal por categoria', () => {
    const map = toSpentMap([
      { categoryId: 'a', spent: '150.50' },
      { categoryId: 'b', spent: '10.00' },
    ]);

    expect(map.get('a')?.toFixed(2)).toBe('150.50');
    expect(map.get('b')?.toFixed(2)).toBe('10.00');
  });

  it('trata spent nulo como zero', () => {
    const map = toSpentMap([{ categoryId: 'a', spent: null }]);
    expect(map.get('a')?.toFixed(2)).toBe('0.00');
  });

  it('retorna mapa vazio para lista vazia', () => {
    const map = toSpentMap([]);
    expect(map.size).toBe(0);
  });
});
