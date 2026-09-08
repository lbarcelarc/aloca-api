import Decimal from 'decimal.js';
import { Operation, OperationType } from '../entities/operation.entity';
import { TransactionKind } from '../../transactions/entities/transaction.entity';

/** Os tipos de operação que movimentam caixa, num lugar só. */
export function movesCash(type: OperationType): boolean {
  return (
    type === OperationType.BUY ||
    type === OperationType.SELL ||
    type === OperationType.DIVIDEND ||
    type === OperationType.JCP
  );
}

export function isProvento(type: OperationType): boolean {
  return type === OperationType.DIVIDEND || type === OperationType.JCP;
}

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
  totalAmount: Decimal | null;
}): Decimal {
  if (!movesCash(operation.type)) {
    throw new InvalidCashMovementError(
      'Split, grupamento e bonificação não movimentam caixa: eles mudam a ' +
        'quantidade de cotas, e nenhum dinheiro atravessa a fronteira da ' +
        'carteira por causa deles.',
    );
  }

  // PROVENTO: o valor é o que foi CREDITADO, e não há taxa a somar nem a
  // subtrair. `totalAmount` é definido como o valor LÍQUIDO recebido —
  // que é o que o extrato mostra e o que de fato atravessou para o caixa.
  //
  // No JCP isso deixa os 15% retidos na fonte de fora, e o vazamento é
  // DECLARADO em vez de disfarçado: é da mesma família do IR e do IOF
  // retidos num resgate de renda fixa, que a série de patrimônio já
  // declara e já convive. Ver a nota de `gainDoesNotAnswer`.
  if (isProvento(operation.type)) {
    const amount = (operation.totalAmount ?? new Decimal(0)).toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    );
    if (amount.lessThanOrEqualTo(0)) {
      throw new InvalidCashMovementError(
        'O valor do provento precisa ser maior que zero',
      );
    }
    return amount;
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
  // PROVENTO é INCOME, não TRANSFER, e em receita o CHECK exige
  // `accountId` preenchido e `destinationAccountId` NULO — a conta é onde
  // o dinheiro entrou, e não há "outro lado" a representar porque o
  // dinheiro é novo para o caixa. Pôr a conta no destino aqui, por
  // analogia com a venda, faria a linha ser recusada pelo banco.
  if (isProvento(type)) {
    return { accountId: cashAccountId, destinationAccountId: null };
  }
  return type === OperationType.BUY
    ? { accountId: cashAccountId, destinationAccountId: null }
    : { accountId: null, destinationAccountId: cashAccountId };
}

/**
 * O TIPO da linha de caixa. É aqui que a decisão do Bloco 4b vira código:
 * compra e venda são o mesmo dinheiro mudando de lugar dentro do
 * patrimônio (`TRANSFER`); provento é dinheiro atravessando a fronteira
 * para dentro do caixa, que está FORA do patrimônio (`INCOME`).
 */
export function cashMovementKind(type: OperationType): TransactionKind {
  return isProvento(type) ? TransactionKind.INCOME : TransactionKind.TRANSFER;
}

export function describeCashMovement(
  operation: Pick<Operation, 'type'>,
  ticker: string,
): string {
  switch (operation.type) {
    case OperationType.BUY:
      return `Compra de ${ticker}`;
    case OperationType.DIVIDEND:
      return `Dividendo de ${ticker}`;
    case OperationType.JCP:
      return `JCP de ${ticker}`;
    default:
      return `Venda de ${ticker}`;
  }
}
