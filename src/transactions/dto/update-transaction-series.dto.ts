import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * Edição em lote de uma série — de PARCELAS ou de OCORRÊNCIAS de uma regra
 * de recorrência. Só afeta linhas PENDING desta competência em diante:
 * paga ou cancelada nunca é alterada, porque é fato consumado.
 *
 * ⚠️ AS DUAS SÉRIES ACEITAM CAMPOS DIFERENTES, e a diferença é `amount`.
 *
 * Em PARCELAMENTO o valor não se edita em lote: `amount` de cada parcela
 * sai de `splitInstallments` sobre o total do plano, e mudar uma parcela
 * sem re-dividir faria a soma das doze deixar de ser o que foi comprado.
 *
 * Em RECORRÊNCIA o valor é justamente o caso principal — o aluguel
 * reajusta —, e não há total a preservar: cada ocorrência é um
 * compromisso próprio. Mandar `amount` numa série de parcelas responde
 * 400 com a razão, nunca ignora em silêncio.
 */
export class UpdateTransactionSeriesDto {
  @ApiPropertyOptional({ example: 'Assinatura streaming', maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @ApiPropertyOptional({
    example: '1600.00',
    description:
      'Só em série de RECORRÊNCIA. Em parcelamento é recusado com 400: o ' +
      'valor da parcela vem da divisão do total do plano.',
  })
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount?: string;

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
