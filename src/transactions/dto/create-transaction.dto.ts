import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { TransactionType } from '../entities/category.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export class CreateTransactionDto {
  @IsEnum(TransactionType)
  type: TransactionType;

  @IsString()
  @MaxLength(160)
  description: string;

  @IsUUID()
  categoryId: string;

  /** Valor total do lançamento (ou do plano de parcelamento). Ex: "1234.56". */
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount: string;

  /** Mês de competência da primeira parcela — normalizado para o dia 1. */
  @IsDateString()
  competenceDate: string;

  /** Data de vencimento da primeira parcela. */
  @IsDateString()
  dueDate: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(360)
  installmentTotal?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
