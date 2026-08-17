import Decimal from 'decimal.js';
import { Operation } from '../../operations/entities/operation.entity';
import { extractRawSaleEvents } from './sale-extraction.util';

export interface CryptoSaleEvent {
  referenceMonth: string;
  valorVenda: Decimal;
  ganho: Decimal;
}

/**
 * Extração de vendas para cripto: mesmo cálculo de ganho das ações
 * (reaproveita o replay do position-calculator), mas sem rótulo de
 * modalidade — a legislação brasileira não distingue day trade de swing
 * trade para criptoativos.
 */
export function extractCryptoSaleEvents(
  operations: Operation[],
): CryptoSaleEvent[] {
  return extractRawSaleEvents(operations).map((raw) => ({
    referenceMonth: raw.referenceMonth,
    valorVenda: raw.valorVenda,
    ganho: raw.ganho,
  }));
}
