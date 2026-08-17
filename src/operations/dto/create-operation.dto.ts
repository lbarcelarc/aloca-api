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
  @IsEnum(OperationType)
  type: OperationType;

  @IsUUID()
  assetId: string;

  @IsUUID()
  custodianId: string;

  @IsDateString()
  operationDate: string;

  // BUY / SELL
  @ValidateIf(isTradeType)
  @Matches(QTY_REGEX, {
    message: 'quantity deve ser um número válido, ex: "10.5"',
  })
  quantity?: string;

  @ValidateIf(isTradeType)
  @Matches(PRICE_REGEX, {
    message: 'unitPrice deve ser um número válido, ex: "34.90"',
  })
  unitPrice?: string;

  @ValidateIf(isTradeType)
  @IsOptional()
  @Matches(MONEY_REGEX, { message: 'fees deve ser um valor monetário válido' })
  fees?: string;

  // SPLIT / REVERSE_SPLIT
  @ValidateIf(isSplitType)
  @IsInt()
  @Min(1)
  splitRatioFrom?: number;

  @ValidateIf(isSplitType)
  @IsInt()
  @Min(1)
  splitRatioTo?: number;

  // BONUS
  @ValidateIf(isBonusType)
  @Matches(QTY_REGEX, {
    message: 'bonusQuantity deve ser um número válido, ex: "10"',
  })
  bonusQuantity?: string;

  @ValidateIf(isBonusType)
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'bonusCostValue deve ser um valor monetário válido',
  })
  bonusCostValue?: string;

  // DIVIDEND / JCP
  @ValidateIf(isCashType)
  @Matches(MONEY_REGEX, {
    message: 'totalAmount deve ser um valor monetário válido',
  })
  totalAmount?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
