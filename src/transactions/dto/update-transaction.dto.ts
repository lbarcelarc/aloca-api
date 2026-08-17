import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/** Edição de uma única parcela/transação. Bloqueada se já estiver PAID ou CANCELED. */
export class UpdateTransactionDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
