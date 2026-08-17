import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * Edição em lote de uma série de parcelas. Só afeta parcelas com status PENDING
 * — parcelas já pagas ou canceladas nunca são alteradas por essa rota.
 * Não altera valor por parcela (isso exigiria re-split do plano).
 */
export class UpdateTransactionSeriesDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
