import Decimal from 'decimal.js';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';
import { calculatePositionTimeline } from '../../operations/utils/position-calculator.util';
import { normalizeToFirstOfMonth } from '../../transactions/utils/date.util';
import { TaxModality } from '../entities/tax-monthly-assessment.entity';
import { isDayTrade } from './day-trade.util';

export interface SaleEvent {
  referenceMonth: string;
  modality: TaxModality;
  valorVenda: Decimal;
  ganho: Decimal;
}

/**
 * Extrai os eventos de venda de um único par (assetId, custodianId),
 * reaproveitando o replay do position-calculator para saber o preço médio
 * no momento de cada venda (sempre igual ao PM antes e depois da venda).
 */
export function extractSaleEvents(
  operations: Operation[],
  dayTradeSet: Set<string>,
): SaleEvent[] {
  const timeline = calculatePositionTimeline(operations);
  const sales: SaleEvent[] = [];

  for (const entry of timeline) {
    const op = entry.operation;
    if (op.type !== OperationType.SELL) continue;

    const valorVenda = op.quantity!.times(op.unitPrice!);
    const custo = op.quantity!.times(entry.positionBefore.avgPrice);
    const ganho = valorVenda.minus(custo);

    sales.push({
      referenceMonth: normalizeToFirstOfMonth(op.operationDate),
      modality: isDayTrade(dayTradeSet, op.assetId, op.operationDate)
        ? TaxModality.DAY
        : TaxModality.SWING,
      valorVenda,
      ganho,
    });
  }

  return sales;
}
