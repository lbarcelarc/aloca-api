import Decimal from 'decimal.js';
import { Operation, OperationType } from '../entities/operation.entity';
import {
  MONEY_SCALE,
  PRICE_SCALE,
  QUANTITY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';

/**
 * DECISÃO DE DESENHO — preço médio e custódia disponível são fatos sobre o par
 * (ativo, custodiante): o que você possui e onde está depositado. Nenhum outro
 * eixo entra aqui.
 *
 * Isto não é conselho abstrato: a Fase 6b acrescentou ao produto um rótulo
 * organizacional (carteira, o pote de patrimônio) e a regra desde o primeiro
 * dia foi que ele NÃO chegasse a este arquivo. Segregar preço médio por um
 * rótulo fragmentaria a base de custo, e essa base alimenta a apuração de IR —
 * o erro sairia daqui e chegaria na declaração. Do mesmo lado, bloquear venda
 * com base num rótulo inventaria uma restrição que a corretora não impõe.
 *
 * As carteiras saíram do produto no segundo grupo do Bloco 1; a regra fica,
 * porque vale para qualquer eixo que alguém queira acrescentar depois.
 */

/**
 * Classe, e não interface, porque a escala de saída é declarada por
 * propriedade e o interceptor só enxerga a declaração em INSTÂNCIA — objeto
 * literal perde o constructor. Quem montar posição a partir daqui precisa
 * devolver a instância (não espalhar em `{ ...position }`).
 *
 * `avgPrice` sai com 8 casas: não é coluna, é valor derivado, e a escala
 * acompanha a de `unitPrice` para permitir conferência manual do preço médio.
 */
export class Position {
  @ResponseScale(QUANTITY_SCALE)
  quantity: Decimal;

  @ResponseScale(PRICE_SCALE)
  avgPrice: Decimal;

  @ResponseScale(MONEY_SCALE)
  totalCost: Decimal;

  constructor(quantity: Decimal, avgPrice: Decimal, totalCost: Decimal) {
    this.quantity = quantity;
    this.avgPrice = avgPrice;
    this.totalCost = totalCost;
  }
}

export interface PositionTimelineEntry {
  operation: Operation;
  /** Posição imediatamente ANTES desta operação ser aplicada. */
  positionBefore: Position;
}

export class InsufficientCustodyError extends Error {
  /**
   * Os dois números viajam com o erro, e não só dentro da mensagem: quem
   * valida uma EDIÇÃO precisa dizer qual venda quebrou e por quanto, e
   * reparsear a frase para descobrir seria transformar texto em contrato.
   */
  readonly available: Decimal;
  readonly requested: Decimal;

  constructor(available: Decimal, requested: Decimal) {
    super(
      `Venda de ${requested.toString()} excede a custódia disponível ` +
        `(${available.toString()}) nessa corretora/custodiante`,
    );
    this.name = 'InsufficientCustodyError';
    this.available = available;
    this.requested = requested;
  }
}

function snapshot(quantity: Decimal, totalCost: Decimal): Position {
  const avgPrice = quantity.isZero()
    ? new Decimal(0)
    : totalCost.dividedBy(quantity);
  return new Position(quantity, avgPrice, totalCost);
}

/** Aplica o efeito de uma única operação sobre uma posição, retornando a nova posição. */
function applyOperation(before: Position, op: Operation): Position {
  let { quantity, totalCost } = before;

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

  return snapshot(quantity, totalCost);
}

/** Ordem em que o ledger é aplicado: data, e o desempate pela ordem de cadastro. */
function sortChronologically(operations: Operation[]): Operation[] {
  return [...operations].sort((a, b) => {
    if (a.operationDate !== b.operationDate) {
      return a.operationDate < b.operationDate ? -1 : 1;
    }
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
}

/**
 * Reconstrói a posição de um único par (assetId, custodianId) processando o
 * histórico de operations em ordem cronológica, e expõe a posição
 * imediatamente ANTES de cada operação — usada pelo módulo fiscal para saber
 * o preço médio no momento de cada venda (que é sempre igual ao preço médio
 * depois, já que venda nunca altera o PM das cotas remanescentes).
 */
export function calculatePositionTimeline(
  operations: Operation[],
): PositionTimelineEntry[] {
  const sorted = sortChronologically(operations);

  let position = snapshot(new Decimal(0), new Decimal(0));
  const timeline: PositionTimelineEntry[] = [];

  for (const op of sorted) {
    timeline.push({ operation: op, positionBefore: position });
    position = applyOperation(position, op);
  }

  return timeline;
}

/**
 * Reconstrói a posição final (quantidade e preço médio) a partir do histórico
 * de operations de um único par (assetId, custodianId). Preço médio é sempre
 * derivado (totalCost / quantity), nunca armazenado.
 */
export function calculatePosition(operations: Operation[]): Position {
  const timeline = calculatePositionTimeline(operations);
  if (timeline.length === 0) {
    return snapshot(new Decimal(0), new Decimal(0));
  }
  const last = timeline[timeline.length - 1];
  return applyOperation(last.positionBefore, last.operation);
}

export interface CustodyBreach {
  /** A operação que ficou sem lastro — nem sempre é a que foi editada. */
  operation: Operation;
  available: Decimal;
  requested: Decimal;
}

/**
 * Percorre a série inteira e devolve a PRIMEIRA venda que fica sem
 * custódia, ou null se o ledger fecha.
 *
 * Existe por causa da EDIÇÃO de operação. `calculatePosition` responde
 * "quebrou", que basta na criação — a operação nova é sempre a última do
 * ponto de vista de quem pediu, e a culpada é evidente. Numa edição não é:
 * reduzir a quantidade de uma compra de janeiro pode deixar sem lastro uma
 * venda de agosto que o usuário nem tinha em mente. Recusar sem dizer qual
 * venda quebrou vira "não pode" sem saída.
 *
 * O mesmo `applyOperation` do resto do arquivo. A alternativa — recalcular
 * custódia aqui — seria uma segunda implementação da regra, capaz de
 * discordar da que vale.
 */
export function findCustodyBreach(
  operations: Operation[],
): CustodyBreach | null {
  let position = snapshot(new Decimal(0), new Decimal(0));

  for (const op of sortChronologically(operations)) {
    try {
      position = applyOperation(position, op);
    } catch (error) {
      if (error instanceof InsufficientCustodyError) {
        return {
          operation: op,
          available: error.available,
          requested: error.requested,
        };
      }
      throw error;
    }
  }

  return null;
}
