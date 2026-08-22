import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';
import { Transform } from 'class-transformer';
import Decimal from 'decimal.js';
import { AssetClass } from '../../assets/entities/asset.entity';
import {
  PRICE_SCALE,
  QUANTITY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';

/**
 * Em multipart TODO campo chega como string, inclusive objeto e booleano —
 * e o ValidationPipe roda ANTES do corpo do controller, então a conversão
 * precisa estar aqui, no DTO, ou `@IsObject`/`@IsBoolean` reprovam o valor
 * cru antes de alguém ter a chance de convertê-lo.
 *
 * JSON inválido volta como string e cai no `@IsObject`, virando um 400 com
 * o nome do campo — nunca um erro de parse três camadas abaixo.
 */
const parseJsonField = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

/** Mapeamento coluna→campo, para sobrescrever o que a detecção propôs. */
export class ColumnMappingDto {
  @ApiPropertyOptional({ example: 'Data do Negócio' })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({ example: 'Tipo de Movimentação' })
  @IsOptional()
  @IsString()
  side?: string;

  @ApiPropertyOptional({ example: 'Código de Negociação' })
  @IsOptional()
  @IsString()
  ticker?: string;

  @ApiPropertyOptional({ example: 'Quantidade' })
  @IsOptional()
  @IsString()
  quantity?: string;

  @ApiPropertyOptional({ example: 'Preço' })
  @IsOptional()
  @IsString()
  unitPrice?: string;

  @ApiPropertyOptional({ example: 'Instituição' })
  @IsOptional()
  @IsString()
  institution?: string;

  @ApiPropertyOptional({ example: 'Mercado' })
  @IsOptional()
  @IsString()
  market?: string;
}

export class PreviewImportDto {
  @ApiPropertyOptional({
    type: ColumnMappingDto,
    description:
      'Sobrescreve o mapeamento detectado, coluna por coluna. Envie só o ' +
      'que quiser corrigir — o resto continua vindo da detecção.',
  })
  @IsOptional()
  @Transform(parseJsonField)
  @IsObject()
  columnMapping?: ColumnMappingDto;

  @ApiPropertyOptional({
    description:
      'Classe do ativo por ticker, para corrigir a proposta do heurístico ' +
      '(ex: {"AAPL34":"BDR"}). A classe DIRIGE A REGRA FISCAL, então ' +
      'confira antes de confirmar.',
    example: { AAPL34: AssetClass.BDR },
  })
  @IsOptional()
  @Transform(parseJsonField)
  @IsObject()
  assetClasses?: Record<string, AssetClass>;

  @ApiPropertyOptional({
    description:
      'Mapeia o nome da instituição do arquivo para uma corretora já ' +
      'cadastrada (ex: {"XP INVESTIMENTOS CCTVM S/A":"<uuid>"}). Sem isso, ' +
      'casa por nome igual ou cria uma nova.',
  })
  @IsOptional()
  @Transform(parseJsonField)
  @IsObject()
  custodianIds?: Record<string, string>;
}

export class ConfirmImportDto extends PreviewImportDto {
  @ApiProperty({
    example: 'a3f1...9c',
    description:
      'Hash devolvido pelo preview. A API é stateless e o arquivo é ' +
      'reenviado; é ele que garante que o lote confirmado é o que foi ' +
      'conferido na tela.',
  })
  @IsString()
  @Length(64, 64)
  fileHash: string;

  @ApiProperty({
    example: true,
    description:
      'Confirmação de que os avisos foram lidos — em especial o de que ' +
      'EVENTOS CORPORATIVOS não vêm no arquivo e o de que a corretagem ' +
      'não vem. Sem `true`, o import é recusado: aviso que não bloqueia é ' +
      'decoração.',
  })
  // Só a string exata 'true' liga, mesma regra de SWAGGER_ENABLED: o
  // default protege um invariante (não importar sem ler o aviso dos
  // eventos corporativos), então não pode depender de coerção generosa.
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  acknowledgedWarnings: boolean;

  @ApiPropertyOptional({
    description:
      'RECUSADO de propósito. Importação nunca movimenta caixa — ver a ' +
      'descrição do endpoint.',
  })
  @IsOptional()
  @IsUUID()
  cashAccountId?: string;
}

export class ImportSourceQueryDto {
  @ApiPropertyOptional({ enum: ['B3_NEGOTIATION'] })
  @IsOptional()
  @IsEnum(['B3_NEGOTIATION'])
  source?: 'B3_NEGOTIATION';
}

/** Posição resultante por par, para conferir contra o extrato da corretora. */
export class ImportPositionPreview {
  @ApiProperty({ example: 'PETR4' })
  ticker: string;

  @ApiProperty({ example: 'XP INVESTIMENTOS CCTVM S/A' })
  custodianName: string;

  @ApiProperty({ example: '300' })
  @ResponseScale(QUANTITY_SCALE)
  quantity: Decimal;

  @ApiProperty({
    example: '34.90000000',
    description:
      'Preço médio resultante. É este número que você compara com o ' +
      'extrato: divergência aqui é o sinal de que falta um evento ' +
      'corporativo (ou a corretagem, que o arquivo não traz).',
  })
  @ResponseScale(PRICE_SCALE)
  avgPrice: Decimal;

  @ApiProperty({
    example: false,
    description: 'Se já havia posição neste par antes da importação.',
  })
  hadPreviousPosition: boolean;
}
