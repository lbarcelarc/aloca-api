import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
  @ApiProperty({ enum: TransactionType, example: TransactionType.EXPENSE })
  @IsEnum(TransactionType)
  type: TransactionType;

  @ApiProperty({ example: 'Compra do mês', maxLength: 160 })
  @IsString()
  @MaxLength(160)
  description: string;

  @ApiProperty({ example: '80275259-c77b-42b3-af2b-130faac80aeb' })
  @IsUUID()
  categoryId: string;

  @ApiProperty({
    example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b',
    description:
      'Conta de caixa de onde o dinheiro sai (ou para onde entra). ' +
      'Obrigatório — é o que permite derivar o saldo. Num parcelamento, ' +
      'todas as parcelas nascem na mesma conta.',
  })
  @IsUUID()
  accountId: string;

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
