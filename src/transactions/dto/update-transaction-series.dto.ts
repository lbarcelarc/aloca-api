import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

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

  @ApiPropertyOptional({ example: '80275259-c77b-42b3-af2b-130faac80aeb' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    example: 'Categoria reclassificada em lote',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
