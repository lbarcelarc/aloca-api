import { ApiPropertyOptional } from '@nestjs/swagger';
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
  @ApiPropertyOptional({ example: 'Compra do mês (ajustada)', maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @ApiPropertyOptional({ example: '80275259-c77b-42b3-af2b-130faac80aeb' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b',
    description:
      'Move o lançamento para outra conta. Como toda edição, só vale ' +
      'enquanto ele estiver PENDING.',
  })
  @IsOptional()
  @IsUUID()
  accountId?: string;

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
