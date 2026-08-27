import { FindOperator } from 'typeorm';

/**
 * Repositório em memória que APLICA o `where` recebido.
 *
 * ---
 * POR QUE ISSO EXISTE
 *
 * Um mock de repositório montado com `findOne.mockResolvedValue(x)` devolve
 * `x` aconteça o que acontecer: ele não olha o `where`, então o teste que o
 * usa não prova nada sobre a consulta. É a forma de teste vazio que já
 * apareceu cinco vezes neste projeto — a mais cara delas foi um
 * `MoreThan`/`MoreThanOrEqual` que o mock fazia parecer equivalentes.
 *
 * O caso que motivou este arquivo era pior, porque tinha nome de garantia:
 * um teste chamado "404 quando a conta não é do usuário" que mandava o mock
 * devolver `null` e depois verificava que deu 404. Ele passaria igual se o
 * service NUNCA tivesse filtrado por `userId`.
 *
 * Com este fake, o teste passa a exercitar o filtro de verdade: as linhas
 * dos dois usuários estão lá, e só o `where` decide qual volta.
 *
 * ---
 * OPERADOR NÃO SUPORTADO ESTOURA, E NUNCA "CASA TUDO"
 *
 * É a regra que impede este arquivo de virar o problema que ele resolve.
 * Um fake que ignorasse silenciosamente um `Between` desconhecido faria a
 * consulta parecer mais frouxa do que é e devolveria linha demais — teste
 * verde sobre comportamento não verificado. Falhar alto obriga quem
 * acrescentar operador novo a ensiná-lo aqui.
 */
export interface FakeRepository<T> {
  rows: T[];
  findOne: (options: { where?: Where<T> }) => Promise<T | null>;
  find: (options?: { where?: Where<T> }) => Promise<T[]>;
  count: (options?: { where?: Where<T> }) => Promise<number>;
  create: (data: Partial<T>) => T;
  save: (data: T) => Promise<T>;
  softRemove: (entity: T) => Promise<T>;
}

type Where<T> =
  Partial<Record<keyof T, unknown>> | Partial<Record<keyof T, unknown>>[];

export function inMemoryRepository<T extends object>(
  seed: T[] = [],
): FakeRepository<T> {
  const rows = [...seed];

  return {
    rows,
    findOne: ({ where }) =>
      Promise.resolve(rows.find((row) => matches(row, where)) ?? null),
    find: (options = {}) =>
      Promise.resolve(rows.filter((row) => matches(row, options.where))),
    count: (options = {}) =>
      Promise.resolve(rows.filter((row) => matches(row, options.where)).length),
    create: (data) => data as T,
    save: (data) => {
      const index = rows.findIndex(
        (row) => (row as { id?: unknown }).id === (data as { id?: unknown }).id,
      );
      if (index >= 0) rows[index] = data;
      else rows.push(data);
      return Promise.resolve(data);
    },
    softRemove: (entity) => {
      (entity as { deletedAt?: Date | null }).deletedAt = new Date();
      return Promise.resolve(entity);
    },
  };
}

/** `where` em array é OR; objeto é AND. Ausência de `where` casa tudo. */
function matches<T extends object>(row: T, where?: Where<T>): boolean {
  if (!where) return true;
  if (Array.isArray(where)) return where.some((w) => matches(row, w));

  return Object.entries(where).every(([key, expected]) =>
    matchValue((row as Record<string, unknown>)[key], expected),
  );
}

function matchValue(actual: unknown, expected: unknown): boolean {
  if (expected instanceof FindOperator) {
    return matchOperator(actual, expected);
  }
  if (actual instanceof Date && expected instanceof Date) {
    return actual.getTime() === expected.getTime();
  }
  return actual === expected;
}

function matchOperator(
  actual: unknown,
  operator: FindOperator<unknown>,
): boolean {
  const value: unknown = operator.value;

  switch (operator.type) {
    case 'isNull':
      return actual === null || actual === undefined;
    case 'not':
      return !matchValue(actual, value);
    case 'in':
      return (value as unknown[]).some((item) => matchValue(actual, item));
    case 'equal':
      return matchValue(actual, value);
    case 'between': {
      const [from, to] = value as [unknown, unknown];
      return (
        actual !== null &&
        actual !== undefined &&
        (actual as never) >= (from as never) &&
        (actual as never) <= (to as never)
      );
    }
    case 'moreThan':
      return (actual as never) > (value as never);
    case 'moreThanOrEqual':
      return (actual as never) >= (value as never);
    case 'lessThan':
      return (actual as never) < (value as never);
    case 'lessThanOrEqual':
      return (actual as never) <= (value as never);
    default:
      throw new Error(
        `inMemoryRepository: operador "${operator.type}" não é suportado. ` +
          'Ensine-o aqui em vez de deixar a consulta passar sem ser aplicada — ' +
          'um operador ignorado devolve linha demais e o teste fica verde sobre ' +
          'comportamento não verificado.',
      );
  }
}
