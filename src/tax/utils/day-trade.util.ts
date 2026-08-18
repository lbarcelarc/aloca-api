import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';

/**
 * Constrói o conjunto de chaves "assetId|operationDate" em que houve compra
 * E venda do mesmo ativo no mesmo dia — sinal de day trade, independente de
 * corretora (uma compra na corretora A e venda na B no mesmo dia ainda conta).
 *
 * DECISÃO DE DESENHO (Fase 6b) — é independente de carteira pela mesma
 * razão, e com mais força: se nem a corretora (que é um fato) quebra a
 * detecção, um rótulo organizacional não pode quebrá-la. Comprar e vender o
 * mesmo ativo no mesmo dia é day trade ainda que o usuário tenha registrado
 * as pontas em potes diferentes. Não acrescente walletId a esta chave.
 */
export function buildDayTradeSet(operations: Operation[]): Set<string> {
  const groups = new Map<string, { hasBuy: boolean; hasSell: boolean }>();

  for (const op of operations) {
    if (op.type !== OperationType.BUY && op.type !== OperationType.SELL) {
      continue;
    }
    const key = `${op.assetId}|${op.operationDate}`;
    const group = groups.get(key) ?? { hasBuy: false, hasSell: false };
    if (op.type === OperationType.BUY) group.hasBuy = true;
    if (op.type === OperationType.SELL) group.hasSell = true;
    groups.set(key, group);
  }

  const dayTradeSet = new Set<string>();
  for (const [key, group] of groups) {
    if (group.hasBuy && group.hasSell) dayTradeSet.add(key);
  }
  return dayTradeSet;
}

export function isDayTrade(
  dayTradeSet: Set<string>,
  assetId: string,
  operationDate: string,
): boolean {
  return dayTradeSet.has(`${assetId}|${operationDate}`);
}
