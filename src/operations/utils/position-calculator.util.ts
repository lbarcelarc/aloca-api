import Decimal from 'decimal.js';
import { Operation, OperationType } from '../entities/operation.entity';

export interface Position {
  quantity: Decimal;
  avgPrice: Decimal;
  totalCost: Decimal;
}

export class InsufficientCustodyError extends Error {
  constructor(available: Decimal, requested: Decimal) {
    super(
      `Venda de ${requested.toString()} excede a custódia disponível ` +
        `(${available.toString()}) nessa corretora/custodiante`,
    );
    this.name = 'InsufficientCustodyError';
  }
}

/**
 * Reconstrói a posição (quantidade e preço médio) a partir do histórico de
 * operations de um único par (assetId, custodianId), processado em ordem
 * cronológica. Preço médio é sempre derivado (totalCost / quantity), nunca
 * armazenado.
 */
export function calculatePosition(operations: Operation[]): Position {
  const sorted = [...operations].sort((a, b) => {
    if (a.operationDate !== b.operationDate) {
      return a.operationDate < b.operationDate ? -1 : 1;
    }
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  let quantity = new Decimal(0);
  let totalCost = new Decimal(0);

  for (const op of sorted) {
    switch (op.type) {
      case OperationType.BUY: {
        const cost = op
          .quantity!.times(op.unitPrice!)
          .plus(op.fees ?? new Decimal(0));
        totalCost = totalCost.plus(cost);
        quantity = quantity.plus(op.quantity!);
        break;
      }

      case OperationType.SELL: {
        if (op.quantity!.greaterThan(quantity)) {
          throw new InsufficientCustodyError(quantity, op.quantity!);
        }
        const remaining = quantity.minus(op.quantity!);
        // reduz o custo total proporcionalmente à quantidade restante (não ao
        // preço de venda) — é isso que mantém o PM das cotas remanescentes
        totalCost = quantity.isZero()
          ? new Decimal(0)
          : totalCost.times(remaining).dividedBy(quantity);
        quantity = remaining;
        break;
      }

      case OperationType.SPLIT:
      case OperationType.REVERSE_SPLIT: {
        const factor = new Decimal(op.splitRatioTo!).dividedBy(
          op.splitRatioFrom!,
        );
        quantity = quantity.times(factor);
        // totalCost não muda -> PM varia na proporção inversa do fator
        break;
      }

      case OperationType.BONUS: {
        quantity = quantity.plus(op.bonusQuantity!);
        totalCost = totalCost.plus(op.bonusCostValue ?? new Decimal(0));
        break;
      }

      case OperationType.DIVIDEND:
      case OperationType.JCP:
        // fluxo de caixa puro — não afeta quantidade nem custo
        break;
    }
  }

  const avgPrice = quantity.isZero()
    ? new Decimal(0)
    : totalCost.dividedBy(quantity);

  return { quantity, avgPrice, totalCost };
}
