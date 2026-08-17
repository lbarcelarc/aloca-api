import Decimal from 'decimal.js';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';
import { calculatePositionTimeline } from '../../operations/utils/position-calculator.util';
import { normalizeToFirstOfMonth } from '../../transactions/utils/date.util';
import { TaxModality } from '../entities/tax-monthly-assessment.entity';
import { isDayTrade } from './day-trade.util';

export interface RawSaleEvent {
  assetId: string;
  operationDate: string;
  referenceMonth: string;
  valorVenda: Decimal;
  ganho: Decimal;
}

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
 * Não sabe nada sobre day trade/modalidade — isso é decidido por quem chama.
 */
export function extractRawSaleEvents(operations: Operation[]): RawSaleEvent[] {
  const timeline = calculatePositionTimeline(operations);
  const sales: RawSaleEvent[] = [];

  for (const entry of timeline) {
    const op = entry.operation;
    if (op.type !== OperationType.SELL) continue;

    const valorVenda = op.quantity!.times(op.unitPrice!);
    const custo = op.quantity!.times(entry.positionBefore.avgPrice);
    const ganho = valorVenda.minus(custo);

    sales.push({
      assetId: op.assetId,
      operationDate: op.operationDate,
      referenceMonth: normalizeToFirstOfMonth(op.operationDate),
      valorVenda,
      ganho,
    });
  }

  return sales;
}

/** Extração para ações/BDR: rotula cada venda como DAY ou SWING trade. */
export function extractSaleEvents(
  operations: Operation[],
  dayTradeSet: Set<string>,
): SaleEvent[] {
  return extractRawSaleEvents(operations).map((raw) => ({
    referenceMonth: raw.referenceMonth,
    modality: isDayTrade(dayTradeSet, raw.assetId, raw.operationDate)
      ? TaxModality.DAY
      : TaxModality.SWING,
    valorVenda: raw.valorVenda,
    ganho: raw.ganho,
  }));
}
