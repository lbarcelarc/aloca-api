import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';

/**
 * A ÚNICA fonte da chave, usada pela construção do conjunto e pela
 * consulta.
 *
 * Montá-la em dois lugares funcionava por acaso enquanto o id era texto:
 * um template literal converte número para string do mesmo jeito nos dois
 * lados, então a troca de uuid por inteiro NÃO quebrou nada aqui — e é
 * justamente por isso que o risco merecia ser fechado. Nenhum teste teria
 * falhado se um dos lados passasse a formatar diferente; day trade
 * deixaria de ser detectado e a alíquota cairia de 20% para 15% em
 * silêncio.
 */
function dayTradeKey(assetId: number, operationDate: string): string {
  return `${assetId}|${operationDate}`;
}

/**
 * Constrói o conjunto de chaves "assetId|operationDate" em que houve compra
 * E venda do mesmo ativo no mesmo dia — sinal de day trade, independente de
 * corretora (uma compra na corretora A e venda na B no mesmo dia ainda conta).
 *
 * DECISÃO DE DESENHO — a chave não ganha nenhum outro eixo, pela mesma razão
 * e com mais força: se nem a corretora (que é um fato) quebra a detecção, um
 * rótulo organizacional não poderia quebrá-la. Foi assim com as carteiras da
 * Fase 6b, enquanto existiram.
 */
export function buildDayTradeSet(operations: Operation[]): Set<string> {
  const groups = new Map<string, { hasBuy: boolean; hasSell: boolean }>();

  for (const op of operations) {
    if (op.type !== OperationType.BUY && op.type !== OperationType.SELL) {
      continue;
    }
    const key = dayTradeKey(op.assetId, op.operationDate);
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
  assetId: number,
  operationDate: string,
): boolean {
  return dayTradeSet.has(dayTradeKey(assetId, operationDate));
}
