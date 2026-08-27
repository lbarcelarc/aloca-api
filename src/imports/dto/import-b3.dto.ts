import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateNested,
  IsInt,
} from 'class-validator';
import { plainToInstance, Transform, Type } from 'class-transformer';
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

  @ApiPropertyOptional({
    example: 'Taxas',
    description:
      'Taxa POR NEGÓCIO. Não existe no relatório da B3 (as taxas estão na ' +
      'nota), mas existe em export de corretora. Se esta coluna for ' +
      'mapeada, `noteCosts` é recusado: duas fontes de taxa no mesmo ' +
      'import somariam duas vezes.',
  })
  @IsOptional()
  @IsString()
  fees?: string;
}

/**
 * Custo total de UMA nota de corretagem — o documento é por pregão, por
 * corretora, e traz um total só cobrindo todos os negócios do dia.
 *
 * A taxa individual de cada negócio não existe nem na nota: distribuir é
 * a única forma possível. O rateio é proporcional ao valor financeiro
 * (ver `allocateByValue`) e a parte de cada negócio aparece no preview,
 * negócio a negócio, antes de qualquer gravação.
 */
export class NoteCostDto {
  @ApiProperty({
    example: '2026-01-05',
    description: 'Data do pregão a que a nota se refere.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'date deve estar no formato YYYY-MM-DD',
  })
  date: string;

  @ApiPropertyOptional({
    example: 'XP INVESTIMENTOS CCTVM S/A',
    description:
      'Corretora da nota, como aparece no arquivo. Omitido, o custo vale ' +
      'para TODOS os negócios daquele dia — o que só é seguro para quem ' +
      'opera numa corretora só.',
  })
  @IsOptional()
  @IsString()
  institution?: string;

  @ApiProperty({
    example: '9.90',
    description:
      'Custo TOTAL da nota: corretagem + emolumentos + liquidação + ISS. ' +
      'É o número que a nota mostra.',
  })
  @Matches(/^\d{1,16}(\.\d{1,2})?$/, {
    message: 'total deve ser um valor monetário válido, ex: "9.90"',
  })
  total: string;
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
      'cadastrada (ex: {"XP INVESTIMENTOS CCTVM S/A": 42}). A CHAVE é o nome ' +
      'que veio no arquivo; o VALOR é o id numérico da corretora. Sem isso, ' +
      'casa por nome igual ou cria uma nova.',
  })
  @IsOptional()
  @Transform(parseJsonField)
  @IsObject()
  custodianIds?: Record<string, number>;

  @ApiPropertyOptional({
    type: [NoteCostDto],
    description:
      'Custos das notas de corretagem, um item por (dia, corretora). São ' +
      'rateados proporcionalmente ao valor financeiro de cada negócio, e o ' +
      'preview mostra quanto coube a cada um. Sem isso, o preço médio ' +
      'importado nasce ABAIXO do real — o que erra a apuração de IR.',
  })
  @IsOptional()
  // `plainToInstance` DENTRO do transform, e não `@Type`: quando as duas
  // decorações disputam a mesma propriedade, o `@Transform` vence e a
  // conversão do `@Type` nunca roda — os itens chegariam como objeto cru,
  // e o `whitelist` do ValidationPipe recusaria cada campo com "property
  // date should not exist".
  @Transform(({ value }) => {
    const parsed = parseJsonField({ value });
    return Array.isArray(parsed)
      ? plainToInstance(NoteCostDto, parsed)
      : parsed;
  })
  @IsArray()
  @ValidateNested({ each: true })
  noteCosts?: NoteCostDto[];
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
  @IsInt()
  @Type(() => Number)
  cashAccountId?: number;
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
