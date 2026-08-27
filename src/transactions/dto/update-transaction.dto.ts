import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/** Edição de uma única parcela/transação. Bloqueada se já estiver PAID ou CANCELED. */
export class UpdateTransactionDto {
  @ApiPropertyOptional({ example: 'Compra do mês (ajustada)', maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @ApiPropertyOptional({ example: 42 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  categoryId?: number;

  @ApiPropertyOptional({
    example: 42,
    description:
      'Move o lançamento para outra conta (numa transferência, é a conta ' +
      'de ORIGEM). Como toda edição, só vale enquanto ele estiver PENDING.',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  accountId?: number;

  @ApiPropertyOptional({
    example: 42,
    description:
      'Conta de DESTINO — só faz sentido em transferência; em receita ou ' +
      'despesa, responde 400.',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  destinationAccountId?: number;

  @ApiPropertyOptional({ example: '150.00' })
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount?: string;

  @ApiPropertyOptional({ example: '2026-08-15' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({
    example: 'Renegociado com o vendedor',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
