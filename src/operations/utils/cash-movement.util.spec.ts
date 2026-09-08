import Decimal from 'decimal.js';
import { OperationType } from '../entities/operation.entity';
import { TransactionKind } from '../../transactions/entities/transaction.entity';
import {
  calculateCashMovementAmount,
  cashMovementKind,
  cashMovementSides,
  describeCashMovement,
  InvalidCashMovementError,
} from './cash-movement.util';

describe('cash-movement.util', () => {
  const trade = (
    type: OperationType,
    quantity: string,
    unitPrice: string,
    fees: string | null,
  ) => ({
    type,
    quantity: new Decimal(quantity),
    unitPrice: new Decimal(unitPrice),
    fees: fees === null ? null : new Decimal(fees),
    totalAmount: null,
  });

  const provento = (type: OperationType, totalAmount: string | null) => ({
    type,
    quantity: null,
    unitPrice: null,
    fees: null,
    totalAmount: totalAmount === null ? null : new Decimal(totalAmount),
  });

  it('na compra, SOMA as taxas: é o desembolso, não a base de custo', () => {
    const amount = calculateCashMovementAmount(
      trade(OperationType.BUY, '100', '34.90', '9.90'),
    );

    // 100 × 34,90 = 3.490,00 + 9,90 de corretagem.
    expect(amount.toFixed(2)).toBe('3499.90');
    // O preço médio da posição é 34,999 (taxas rateadas por cota), e
    // 100 × 34,999 dá os mesmos 3.499,90 — mas por caminhos diferentes:
    // debitar `quantidade × preço` (3.490,00) tiraria da conta menos do
    // que saiu, com erro pequeno, silencioso e cumulativo.
    expect(amount.toFixed(2)).not.toBe('3490.00');
  });

  it('na venda, SUBTRAI as taxas: é o que entrou na conta', () => {
    const amount = calculateCashMovementAmount(
      trade(OperationType.SELL, '100', '40.00', '9.90'),
    );

    expect(amount.toFixed(2)).toBe('3990.10');
  });

  it('sem taxas, é quantidade × preço', () => {
    const amount = calculateCashMovementAmount(
      trade(OperationType.BUY, '10', '25.50', null),
    );

    expect(amount.toFixed(2)).toBe('255.00');
  });

  it('quantiza em 2 casas, sem passar por float', () => {
    // 0.1 × 0.2 em float dá 0.020000000000000004.
    const amount = calculateCashMovementAmount(
      trade(OperationType.BUY, '3', '0.335', null),
    );

    // 1,005 arredonda para cima em HALF_UP.
    expect(amount.toFixed(2)).toBe('1.01');
  });

  it('recusa venda cujas taxas comem o produto inteiro', () => {
    // Valor negativo inverteria o sinal do movimento no saldo: a venda
    // entraria como saída de dinheiro, em silêncio.
    expect(() =>
      calculateCashMovementAmount(
        trade(OperationType.SELL, '1', '10.00', '15.00'),
      ),
    ).toThrow(InvalidCashMovementError);
  });

  it.each([
    OperationType.SPLIT,
    OperationType.REVERSE_SPLIT,
    OperationType.BONUS,
  ])('recusa %s, que muda cotas e não move dinheiro', (type) => {
    expect(() =>
      calculateCashMovementAmount({
        type,
        quantity: null,
        unitPrice: null,
        fees: null,
        totalAmount: new Decimal('100'),
      }),
    ).toThrow(InvalidCashMovementError);
  });

  describe('provento', () => {
    it.each([OperationType.DIVIDEND, OperationType.JCP])(
      '%s vale o totalAmount, sem taxa a somar nem a subtrair',
      (type) => {
        expect(
          calculateCashMovementAmount(provento(type, '180.00')).toFixed(2),
        ).toBe('180.00');
      },
    );

    it('NÃO usa quantidade × preço, que são nulos no provento', () => {
      // Se a fórmula da compra escapasse para cá, o resultado seria zero:
      // R$ 0,00 na conta é plausível numa tela e nunca seria desmentido.
      const amount = calculateCashMovementAmount(
        provento(OperationType.DIVIDEND, '42.35'),
      );
      expect(amount.toFixed(2)).toBe('42.35');
      expect(amount.isZero()).toBe(false);
    });

    it('recusa provento sem valor, em vez de creditar zero', () => {
      expect(() =>
        calculateCashMovementAmount(provento(OperationType.JCP, null)),
      ).toThrow(InvalidCashMovementError);
    });
  });

  describe('tipo da linha de caixa', () => {
    // A decisão central do Bloco 4b, e a mais fácil de reverter por
    // engano: TRANSFER também caberia no CHECK e não exigiria migration
    // nenhuma — daria o saldo certo com o significado errado, e o
    // provento nunca apareceria em `income` do resumo do mês.
    it.each([OperationType.BUY, OperationType.SELL])(
      '%s é TRANSFER: o mesmo dinheiro mudando de lugar dentro do patrimônio',
      (type) => {
        expect(cashMovementKind(type)).toBe(TransactionKind.TRANSFER);
      },
    );

    it.each([OperationType.DIVIDEND, OperationType.JCP])(
      '%s é INCOME: o caixa está fora do patrimônio, então o dinheiro entra',
      (type) => {
        expect(cashMovementKind(type)).toBe(TransactionKind.INCOME);
      },
    );
  });

  describe('descrição', () => {
    it('separa dividendo de JCP, que têm tributação diferente', () => {
      expect(
        describeCashMovement({ type: OperationType.DIVIDEND }, 'PETR4'),
      ).toBe('Dividendo de PETR4');
      expect(describeCashMovement({ type: OperationType.JCP }, 'PETR4')).toBe(
        'JCP de PETR4',
      );
    });
  });

  describe('lados do movimento', () => {
    it('compra tira da conta: conta na origem, destino vazio', () => {
      // O lado de fora do caixa é a AUSÊNCIA de conta — o investimento
      // não é conta, e inventar uma faria aparecer no consolidado um
      // saldo que não é dinheiro disponível.
      expect(cashMovementSides(OperationType.BUY, 1005)).toEqual({
        accountId: 1005,
        destinationAccountId: null,
      });
    });

    it('venda põe na conta: origem vazia, conta no destino', () => {
      expect(cashMovementSides(OperationType.SELL, 1005)).toEqual({
        accountId: null,
        destinationAccountId: 1005,
      });
    });

    it.each([OperationType.DIVIDEND, OperationType.JCP])(
      '%s põe a conta na ORIGEM, não no destino como a venda',
      (type) => {
        // Provento é INCOME, e em receita o CHECK exige `accountId`
        // preenchido e `destinationAccountId` NULO. Copiar a forma da
        // venda por analogia — "dinheiro entrando, logo destino" — faria
        // o Postgres recusar a linha.
        expect(cashMovementSides(type, 1005)).toEqual({
          accountId: 1005,
          destinationAccountId: null,
        });
      },
    );
  });
});
