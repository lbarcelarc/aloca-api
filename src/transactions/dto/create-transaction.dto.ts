import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { TransactionType } from '../entities/category.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export class CreateTransactionDto {
  @ApiProperty({ enum: TransactionType, example: TransactionType.EXPENSE })
  @IsEnum(TransactionType)
  type: TransactionType;

  @ApiProperty({ example: 'Compra do mês', maxLength: 160 })
  @IsString()
  @MaxLength(160)
  description: string;

  @ApiProperty({ example: 42 })
  @IsInt()
  @Type(() => Number)
  categoryId: number;

  @ApiProperty({
    example: 42,
    description:
      'Conta de caixa de onde o dinheiro sai (ou para onde entra). ' +
      'Obrigatório — é o que permite derivar o saldo. Num parcelamento, ' +
      'todas as parcelas nascem na mesma conta.',
  })
  @IsInt()
  @Type(() => Number)
  accountId: number;

  @ApiProperty({
    example: '1234.56',
    description:
      'Valor total do lançamento (ou do plano de parcelamento, se installmentTotal > 1).',
  })
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount: string;

  @ApiProperty({
    example: '2026-08-01',
    description:
      'Mês de competência da primeira parcela — normalizado para o dia 1.',
  })
  @IsDateString()
  competenceDate: string;

  @ApiProperty({
    example: '2026-08-10',
    description: 'Data de vencimento da primeira parcela.',
  })
  @IsDateString()
  dueDate: string;

  @ApiPropertyOptional({ example: 3, minimum: 1, maximum: 360, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(360)
  installmentTotal?: number;

  @ApiPropertyOptional({
    example: 'Compra parcelada no cartão Nubank',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
