import Decimal from 'decimal.js';
import { Operation, OperationType } from '../entities/operation.entity';

export class InvalidCashMovementError extends Error {}

/**
 * Valor FINANCEIRO EFETIVO de uma operação — o que de fato saiu ou entrou
 * da conta:
 *
 *     compra:  quantidade × preço unitário + taxas
 *     venda:   quantidade × preço unitário − taxas
 *
 * **Este número NÃO é a base de custo da posição, e está certo assim.**
 * São duas grandezas com significados diferentes: o preço médio incorpora
 * as taxas rateadas por cota (100 ações a 34,90 com 9,90 de corretagem dão
 * PM de 34,999), enquanto o caixa registra o desembolso total de 3.499,90.
 * Debitar `quantidade × preço` tiraria da conta menos do que saiu, e o
 * erro seria pequeno, silencioso e cumulativo — a pior combinação.
 *
 * Quantiza em 2 casas na saída: `quantity` tem 8 casas e `unitPrice`
 * também, então o produto pode ter até 16. Dinheiro tem 2, e o
 * arredondamento acontece aqui, uma vez, em vez de ficar implícito no
 * `DecimalTransformer` na hora de gravar.
 */
export function calculateCashMovementAmount(operation: {
  type: OperationType;
  quantity: Decimal | null;
  unitPrice: Decimal | null;
  fees: Decimal | null;
}): Decimal {
  if (
    operation.type !== OperationType.BUY &&
    operation.type !== OperationType.SELL
  ) {
    throw new InvalidCashMovementError(
      'Só compra e venda movimentam caixa nesta versão',
    );
  }

  const quantity = operation.quantity ?? new Decimal(0);
  const unitPrice = operation.unitPrice ?? new Decimal(0);
  const fees = operation.fees ?? new Decimal(0);

  const gross = quantity.times(unitPrice);
  const net =
    operation.type === OperationType.BUY ? gross.plus(fees) : gross.minus(fees);

  const amount = net.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  if (amount.lessThanOrEqualTo(0)) {
    // Venda cujas taxas comem o produto inteiro. Gravar um valor negativo
    // inverteria o sinal do movimento no saldo, em silêncio: a linha
    // entraria como saída de dinheiro numa venda. Melhor recusar a
    // entrada do que aceitar um número que mente.
    throw new InvalidCashMovementError(
      'O valor financeiro da operação precisa ser maior que zero — ' +
        'confira as taxas informadas',
    );
  }

  return amount;
}

/**
 * Direção do movimento. Compra tira dinheiro da conta; venda põe.
 *
 * O lado de FORA do caixa é a ausência de conta: o investimento não é uma
 * conta, e inventar uma ("Investimentos") faria aparecer no consolidado um
 * saldo que não é dinheiro disponível. A ponte para o portfólio é o
 * `operationId`, não uma linha em `accounts`.
 */
export function cashMovementSides(
  type: OperationType,
  cashAccountId: number,
): { accountId: number | null; destinationAccountId: number | null } {
  return type === OperationType.BUY
    ? { accountId: cashAccountId, destinationAccountId: null }
    : { accountId: null, destinationAccountId: cashAccountId };
}

export function describeCashMovement(
  operation: Pick<Operation, 'type'>,
  ticker: string,
): string {
  return operation.type === OperationType.BUY
    ? `Compra de ${ticker}`
    : `Venda de ${ticker}`;
}
