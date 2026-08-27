import { ApiProperty } from '@nestjs/swagger';
import Decimal from 'decimal.js';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';

export enum CashMovementDirection {
  /** Compra: o dinheiro SAIU da conta. */
  DEBIT = 'DEBIT',
  /** Venda: o dinheiro ENTROU na conta. */
  CREDIT = 'CREDIT',
}

/**
 * O movimento de caixa que a operação gerou, exposto junto dela para o
 * front poder mostrar de onde o dinheiro saiu (ou onde entrou) sem uma
 * segunda chamada.
 *
 * CLASSE com `@ResponseScale`, e não objeto literal: o
 * DecimalSerializerInterceptor só acha a escala declarada em INSTÂNCIA da
 * classe decorada.
 */
export class OperationCashMovement {
  @ApiProperty({ example: 42 })
  transactionId: number;

  @ApiProperty({ example: 42 })
  accountId: number;

  @ApiProperty({
    enum: CashMovementDirection,
    example: CashMovementDirection.DEBIT,
    description: 'DEBIT em compra (saiu da conta), CREDIT em venda (entrou).',
  })
  direction: CashMovementDirection;

  @ApiProperty({
    example: '3499.90',
    description:
      'Valor financeiro EFETIVO: quantidade × preço + taxas na compra, ' +
      '− taxas na venda. Não é a base de custo da posição — o preço médio ' +
      'rateia as taxas por cota, este número é o desembolso total.',
  })
  @ResponseScale(MONEY_SCALE)
  amount: Decimal;

  @ApiProperty({ example: '2026-01-05T12:00:00.000Z' })
  paidAt: Date | null;
}
