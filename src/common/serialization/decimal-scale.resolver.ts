import { DataSource } from 'typeorm';
import { getDeclaredScale, MONEY_SCALE } from './response-scale.decorator';

/**
 * Descobre com quantas casas um Decimal sai na resposta, nesta ordem:
 *
 * 1. `@ResponseScale(n)` na propriedade — objetos calculados, que não têm
 *    coluna (Position, RedemptionResult);
 * 2. `scale` da coluna no metadata do TypeORM — a mesma escala que o
 *    DecimalTransformer usa ao gravar, então a resposta sai idêntica ao que
 *    a coluna guarda;
 * 3. duas casas — default de dinheiro, que é o que sobra em objeto literal
 *    montado por service (ex: o `spent` do orçamento).
 */
export class DecimalScaleResolver {
  private readonly cache = new Map<string, number>();

  constructor(private readonly dataSource?: DataSource) {}

  resolve(constructor: unknown, property: string): number {
    const declared = getDeclaredScale(constructor, property);
    if (declared !== undefined) return declared;

    const name =
      typeof constructor === 'function' ? constructor.name : undefined;
    if (!name || name === 'Object' || !this.dataSource) return MONEY_SCALE;

    const key = `${name}.${property}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;

    const scale = this.columnScale(constructor, property) ?? MONEY_SCALE;
    this.cache.set(key, scale);
    return scale;
  }

  private columnScale(
    constructor: unknown,
    property: string,
  ): number | undefined {
    try {
      const target = constructor as new (...args: never[]) => object;
      if (!this.dataSource?.hasMetadata(target)) return undefined;
      const column = this.dataSource
        .getMetadata(target)
        .findColumnWithPropertyName(property);
      return column?.scale;
    } catch {
      // Classe que não é entity: cai no default, nunca derruba a resposta.
      return undefined;
    }
  }
}
