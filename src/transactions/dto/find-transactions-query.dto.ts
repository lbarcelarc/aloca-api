import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import {
  TransactionKind,
  TransactionStatus,
} from '../entities/transaction.entity';

export class FindTransactionsQueryDto {
  @ApiPropertyOptional({
    example: '2026-08-01',
    description:
      'Filtra por mês de competência (qualquer dia do mês desejado).',
  })
  @IsOptional()
  @IsDateString()
  month?: string;

  @ApiPropertyOptional({
    enum: TransactionStatus,
    example: TransactionStatus.PENDING,
  })
  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @ApiPropertyOptional({
    enum: TransactionKind,
    example: TransactionKind.EXPENSE,
    description:
      'INCOME, EXPENSE ou TRANSFER. Aceita TRANSFER para listar só as ' +
      'transferências.',
  })
  @IsOptional()
  @IsEnum(TransactionKind)
  type?: TransactionKind;

  @ApiPropertyOptional({ example: 42 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  categoryId?: number;

  @ApiPropertyOptional({
    example: 42,
    description:
      'Filtra os lançamentos de uma conta de caixa. Casa origem E ' +
      'destino: o extrato de uma conta mostra a transferência que entrou ' +
      'nela, não só a que saiu.',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  accountId?: number;
}
