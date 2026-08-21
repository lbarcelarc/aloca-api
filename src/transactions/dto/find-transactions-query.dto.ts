import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, IsUUID } from 'class-validator';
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

  @ApiPropertyOptional({ example: '80275259-c77b-42b3-af2b-130faac80aeb' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b',
    description:
      'Filtra os lançamentos de uma conta de caixa. Casa origem E ' +
      'destino: o extrato de uma conta mostra a transferência que entrou ' +
      'nela, não só a que saiu.',
  })
  @IsOptional()
  @IsUUID()
  accountId?: string;
}
