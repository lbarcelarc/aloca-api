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
  @ApiProperty({ example: '3e4f5a6b-7c8d-4e9f-a0b1-c2d3e4f5a6b7' })
  transactionId: string;

  @ApiProperty({ example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b' })
  accountId: string;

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
