import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, IsInt } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Edição em lote de uma série de parcelas. Só afeta parcelas com status PENDING
 * — parcelas já pagas ou canceladas nunca são alteradas por essa rota.
 * Não altera valor por parcela (isso exigiria re-split do plano).
 */
export class UpdateTransactionSeriesDto {
  @ApiPropertyOptional({ example: 'Assinatura streaming', maxLength: 160 })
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
    example: 'Categoria reclassificada em lote',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
