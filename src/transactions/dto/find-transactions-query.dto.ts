import { IsDateString, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { TransactionType } from '../entities/category.entity';
import { TransactionStatus } from '../entities/transaction.entity';

export class FindTransactionsQueryDto {
  /** Filtra por mês de competência (qualquer dia do mês desejado). */
  @IsOptional()
  @IsDateString()
  month?: string;

  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @IsOptional()
  @IsEnum(TransactionType)
  type?: TransactionType;

  @IsOptional()
  @IsUUID()
  categoryId?: string;
}
