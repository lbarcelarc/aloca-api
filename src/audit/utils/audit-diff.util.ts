import Decimal from 'decimal.js';

export type AuditChanges = Record<string, { before: unknown; after: unknown }>;

/**
 * Campos que nunca entram no log, mesmo que a entity seja auditada. É a
 * segunda barreira contra vazar dado sensível: a primeira é a allow-list de
 * entities (User e RefreshToken estão fora dela), esta aqui protege contra
 * uma entity futura que carregue segredo em algum campo.
 */
const SENSITIVE_FIELD_PATTERNS = [
  'password',
  'token',
  'secret',
  'hash',
  'salt',
];

/**
 * Ruído: `createdAt`/`updatedAt` viriam em toda alteração sem dizer nada que
 * o próprio `createdAt` do log já não diga, e `deletedAt` é redundante com
 * `action = DELETE`.
 */
const IGNORED_FIELDS = ['createdAt', 'updatedAt', 'deletedAt'];

export function isSensitiveField(field: string): boolean {
  const normalized = field.toLowerCase();
  return SENSITIVE_FIELD_PATTERNS.some((pattern) =>
    normalized.includes(pattern),
  );
}

/**
 * Monta o diff campo a campo entre dois estados do mesmo registro.
 *
 * Só entra no resultado o campo que de fato mudou — por isso um UPDATE de
 * `markPaid` grava duas chaves, e não as vinte colunas da Transaction.
 * CREATE (before null) e DELETE (after null) gravam o registro inteiro por
 * definição: são o estado inicial e o estado final, que é o que permite
 * reconstruir o histórico.
 *
 * A comparação é feita sobre o valor NORMALIZADO, e não com `!==` sobre o
 * valor cru, porque campo monetário é objeto `Decimal`: comparar por
 * referência marcaria como alterado todo campo que passou por
 * `new Decimal(...)` sem mudar de valor.
 */
export function buildAuditChanges(
  fields: string[],
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): AuditChanges {
  const changes: AuditChanges = {};

  for (const field of fields) {
    if (IGNORED_FIELDS.includes(field)) continue;
    if (isSensitiveField(field)) continue;

    const previous = normalize(before?.[field]);
    const next = normalize(after?.[field]);

    // Cobre também o campo nulo dos dois lados (Operation tem muita coluna
    // nula por tipo de operação): nulo == nulo, não vira linha no log.
    if (previous === next) continue;

    changes[field] = { before: previous, after: next };
  }

  return changes;
}

function normalize(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (Decimal.isDecimal(value)) return value.toString();
  if (value instanceof Date) return value.toISOString();
  // Colunas do projeto são escalares; isto é rede de segurança para um jsonb
  // futuro — serializado, nunca "[object Object]".
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}
