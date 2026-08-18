/** Escalas padrão do projeto, para não repetir número mágico em cada classe. */
export const MONEY_SCALE = 2;
export const QUANTITY_SCALE = 8;
export const PRICE_SCALE = 8;
export const RATE_SCALE = 4;

const SCALES = Symbol('responseScales');

type ScaleCarrier = { [SCALES]?: Record<string, number> };

/**
 * Declara com quantas casas decimais a propriedade sai na resposta HTTP.
 *
 * Só é necessário em objeto CALCULADO (que não tem coluna no banco): para
 * entity, o DecimalSerializerInterceptor lê a escala do metadata do TypeORM,
 * que já é a fonte da verdade — ver decimal-scale.resolver.ts.
 *
 * Exige que o objeto devolvido seja INSTÂNCIA da classe decorada. Espalhar
 * (`{ ...position }`) produz objeto literal, cujo constructor é Object, e a
 * escala declarada se perde — nesse caso a serialização cai no default de
 * dinheiro (2 casas).
 */
export function ResponseScale(scale: number): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    const carrier = target.constructor as ScaleCarrier;
    // Cópia própria por classe: subclasse não pode escrever no mapa da mãe.
    if (!Object.prototype.hasOwnProperty.call(carrier, SCALES)) {
      carrier[SCALES] = { ...(carrier[SCALES] ?? {}) };
    }
    carrier[SCALES]![String(propertyKey)] = scale;
  };
}

/** Escala declarada para a propriedade, ou undefined se não houver. */
export function getDeclaredScale(
  constructor: unknown,
  property: string,
): number | undefined {
  if (typeof constructor !== 'function') return undefined;
  return (constructor as ScaleCarrier)[SCALES]?.[property];
}
