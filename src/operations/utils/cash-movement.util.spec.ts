import Decimal from 'decimal.js';
import { OperationType } from '../entities/operation.entity';
import {
  calculateCashMovementAmount,
  cashMovementSides,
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

  it('recusa tipo que não movimenta caixa nesta versão', () => {
    expect(() =>
      calculateCashMovementAmount({
        type: OperationType.DIVIDEND,
        quantity: null,
        unitPrice: null,
        fees: null,
      }),
    ).toThrow(InvalidCashMovementError);
  });

  describe('lados do movimento', () => {
    it('compra tira da conta: conta na origem, destino vazio', () => {
      // O lado de fora do caixa é a AUSÊNCIA de conta — o investimento
      // não é conta, e inventar uma faria aparecer no consolidado um
      // saldo que não é dinheiro disponível.
      expect(cashMovementSides(OperationType.BUY, 'acc-1')).toEqual({
        accountId: 'acc-1',
        destinationAccountId: null,
      });
    });

    it('venda põe na conta: origem vazia, conta no destino', () => {
      expect(cashMovementSides(OperationType.SELL, 'acc-1')).toEqual({
        accountId: null,
        destinationAccountId: 'acc-1',
      });
    });
  });
});
