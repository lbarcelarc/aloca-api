import Decimal from 'decimal.js';

export interface SpentRow {
  categoryId: number;
  spent: string | null;
}

/** Reduz linhas cruas de agregação (SUM por categoria) num mapa categoryId -> Decimal. */
export function toSpentMap(rows: SpentRow[]): Map<number, Decimal> {
  const map = new Map<number, Decimal>();
  for (const row of rows) {
    map.set(row.categoryId, new Decimal(row.spent ?? 0));
  }
  return map;
}
