import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { OperationType } from '../entities/operation.entity';

const QTY_REGEX = /^\d{1,18}(\.\d{1,8})?$/;
const PRICE_REGEX = /^\d{1,18}(\.\d{1,8})?$/;
const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

const isTradeType = (o: CreateOperationDto) =>
  o.type === OperationType.BUY || o.type === OperationType.SELL;
const isSplitType = (o: CreateOperationDto) =>
  o.type === OperationType.SPLIT || o.type === OperationType.REVERSE_SPLIT;
const isBonusType = (o: CreateOperationDto) => o.type === OperationType.BONUS;
const isCashType = (o: CreateOperationDto) =>
  o.type === OperationType.DIVIDEND || o.type === OperationType.JCP;

export class CreateOperationDto {
  @ApiProperty({
    enum: OperationType,
    example: OperationType.BUY,
    description:
      'Define quais dos campos abaixo são obrigatórios (ver descrição de cada um).',
  })
  @IsEnum(OperationType)
  type: OperationType;

  @ApiProperty({ example: '63ad6111-e315-4edb-8b2a-93873fa44835' })
  @IsUUID()
  assetId: string;

  @ApiProperty({ example: '30c30e2f-11f2-4a2e-adb4-58846e1cca29' })
  @IsUUID()
  custodianId: string;

  @ApiProperty({ example: '2026-01-05' })
  @IsDateString()
  operationDate: string;

  /**
   * OPCIONAL, e é isso que permite quem usa só um dos módulos seguir
   * usando. Informado, faz nascer a ponte com o caixa.
   *
   * Chama-se `cashAccountId`, e não `sourceAccountId`, porque numa VENDA a
   * conta é o DESTINO do dinheiro — "source" seria mentira em metade dos
   * casos. É a conta de caixa envolvida, em qualquer direção.
   */
  @ApiPropertyOptional({
    example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b',
    description:
      'Conta de caixa envolvida. Só em BUY/SELL. Informado, gera uma ' +
      'TRANSFER vinculada: a compra DEBITA a conta pelo valor financeiro ' +
      'efetivo (quantidade × preço + taxas) e a venda CREDITA (− taxas). ' +
      'Omitido, a operação não toca no caixa — é opcional para não ' +
      'obrigar quem usa só a carteira. Dividendo e JCP ainda não ' +
      'movimentam caixa (respondem 400): provento é dinheiro NOVO, não o ' +
      'mesmo dinheiro mudando de lugar, e a decisão de como representá-lo ' +
      'é de outra rodada.',
  })
  @IsOptional()
  @IsUUID()
  cashAccountId?: string;

  @ApiPropertyOptional({
    example: '100',
    description: 'Obrigatório para BUY/SELL — quantidade negociada.',
  })
  @ValidateIf(isTradeType)
  @Matches(QTY_REGEX, {
    message: 'quantity deve ser um número válido, ex: "10.5"',
  })
  quantity?: string;

  @ApiPropertyOptional({
    example: '34.90',
    description: 'Obrigatório para BUY/SELL — preço por unidade.',
  })
  @ValidateIf(isTradeType)
  @Matches(PRICE_REGEX, {
    message: 'unitPrice deve ser um número válido, ex: "34.90"',
  })
  unitPrice?: string;

  @ApiPropertyOptional({
    example: '9.90',
    description: 'Opcional em BUY/SELL — corretagem/taxas.',
  })
  @ValidateIf(isTradeType)
  @IsOptional()
  @Matches(MONEY_REGEX, { message: 'fees deve ser um valor monetário válido' })
  fees?: string;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Obrigatório para SPLIT/REVERSE_SPLIT — ex: desdobramento 1:2 tem splitRatioFrom=1.',
  })
  @ValidateIf(isSplitType)
  @IsInt()
  @Min(1)
  splitRatioFrom?: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Obrigatório para SPLIT/REVERSE_SPLIT — ex: desdobramento 1:2 tem splitRatioTo=2.',
  })
  @ValidateIf(isSplitType)
  @IsInt()
  @Min(1)
  splitRatioTo?: number;

  @ApiPropertyOptional({
    example: '10',
    description: 'Obrigatório para BONUS — quantidade de cotas recebidas.',
  })
  @ValidateIf(isBonusType)
  @Matches(QTY_REGEX, {
    message: 'bonusQuantity deve ser um número válido, ex: "10"',
  })
  bonusQuantity?: string;

  @ApiPropertyOptional({
    example: '0.00',
    description:
      'Opcional em BONUS — custo total agregado pela bonificação; default 0 (caso mais comum no Brasil).',
  })
  @ValidateIf(isBonusType)
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'bonusCostValue deve ser um valor monetário válido',
  })
  bonusCostValue?: string;

  @ApiPropertyOptional({
    example: '120.00',
    description: 'Obrigatório para DIVIDEND/JCP — valor recebido.',
  })
  @ValidateIf(isCashType)
  @Matches(MONEY_REGEX, {
    message: 'totalAmount deve ser um valor monetário válido',
  })
  totalAmount?: string;

  @ApiPropertyOptional({
    example: 'Compra via ordem programada',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
