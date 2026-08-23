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
  /**
   * Valor BRUTO da alienação (quantidade × preço), SEM descontar as
   * despesas — e a assimetria com `ganho` é deliberada, não descuido.
   *
   * É por este número que a isenção mensal é aferida (R$ 20 mil em ações,
   * R$ 35 mil em cripto), e o limite é sobre o TOTAL DAS ALIENAÇÕES do
   * mês. Descontar a corretagem daqui aumentaria artificialmente quanto
   * se pode vender antes de perder a isenção.
   */
  valorVenda: Decimal;
  /** Líquido: valor da venda − custo de aquisição − despesas da venda. */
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
    // Despesas da VENDA (corretagem, emolumentos, liquidação) reduzem o
    // ganho tributável: são custo de alienação. Sem isto o imposto sai
    // MAIOR que o devido — o erro cai contra o contribuinte, e em
    // silêncio.
    //
    // Não há contagem dupla com as taxas da COMPRA: aquelas entram no
    // `totalCost` do replay (ver `applyOperation`, caso BUY) e chegam aqui
    // já dentro do `avgPrice`, portanto dentro do `custo`. As taxas da
    // venda, ao contrário, são ignoradas pelo position-calculator de
    // propósito — venda não altera o PM das cotas remanescentes —, então
    // este é o ÚNICO lugar em que elas entram.
    const despesasDaVenda = op.fees ?? new Decimal(0);
    const ganho = valorVenda.minus(custo).minus(despesasDaVenda);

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
