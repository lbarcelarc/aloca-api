import Decimal from 'decimal.js';

export interface SpentRow {
  categoryId: string;
  spent: string | null;
}

/** Reduz linhas cruas de agregação (SUM por categoria) num mapa categoryId -> Decimal. */
export function toSpentMap(rows: SpentRow[]): Map<string, Decimal> {
  const map = new Map<string, Decimal>();
  for (const row of rows) {
    map.set(row.categoryId, new Decimal(row.spent ?? 0));
  }
  return map;
}
