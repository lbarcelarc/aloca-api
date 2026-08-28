import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, Matches } from 'class-validator';
import Decimal from 'decimal.js';
import { AssetClass } from '../../assets/entities/asset.entity';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';
import { PatrimonyBasis } from '../entities/patrimony-snapshot.entity';

const MONTH_REGEX = /^\d{4}-\d{2}(-\d{2})?$/;

export class CaptureSnapshotDto {
  @ApiPropertyOptional({
    example: '2026-07',
    description:
      'Mês de referência (YYYY-MM). Default: o último mês FECHADO. O mês ' +
      'corrente é recusado — mês em aberto ainda muda, e a linha gravada ' +
      'precisa ser estável.',
  })
  @IsOptional()
  @Matches(MONTH_REGEX, { message: 'month deve ser YYYY-MM' })
  month?: string;

  @ApiPropertyOptional({
    enum: PatrimonyBasis,
    default: PatrimonyBasis.COST,
    description:
      'MARKET é recusado enquanto não houver cotação no sistema — o campo ' +
      'existe desde já para que a série nunca misture as duas naturezas.',
  })
  @IsOptional()
  @IsEnum(PatrimonyBasis)
  basis?: PatrimonyBasis;
}

export class FindSnapshotsQueryDto {
  @ApiPropertyOptional({ example: '2026-01' })
  @IsOptional()
  @Matches(MONTH_REGEX, { message: 'from deve ser YYYY-MM' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12' })
  @IsOptional()
  @Matches(MONTH_REGEX, { message: 'to deve ser YYYY-MM' })
  to?: string;

  @ApiPropertyOptional({ enum: PatrimonyBasis, default: PatrimonyBasis.COST })
  @IsOptional()
  @IsEnum(PatrimonyBasis)
  basis?: PatrimonyBasis;
}

export class SnapshotClassValue {
  @ApiProperty({ enum: AssetClass })
  assetClass: AssetClass;

  @ApiProperty({ example: '15400.00' })
  @ResponseScale(MONEY_SCALE)
  value: Decimal;
}

/**
 * Um ponto da série.
 *
 * O RÓTULO VIAJA COM O DADO, e não na documentação: `answers` e
 * `doesNotAnswer` saem em toda resposta justamente para que não dê para
 * desenhar o gráfico sem ter em mãos a pergunta que ele responde.
 * Patrimônio a custo NÃO diz quanto rendeu — diz quanto foi aportado, e
 * confundir as duas é o erro que este campo existe para impedir.
 */
export class PatrimonySnapshotPoint {
  @ApiProperty({ example: '2026-07-01' })
  referenceMonth: string;

  @ApiProperty({ enum: PatrimonyBasis, example: PatrimonyBasis.COST })
  basis: PatrimonyBasis;

  @ApiProperty({
    example: 'Quanto eu aportei ao longo do tempo',
    description: 'A pergunta que este número responde.',
  })
  answers: string;

  @ApiProperty({
    example:
      'Quanto meu patrimônio rendeu — isso exige preço de mercado (basis MARKET), que o sistema ainda não tem',
    description: 'A pergunta que este número NÃO responde.',
  })
  doesNotAnswer: string;

  @ApiProperty({ example: '2026-07-31', description: 'Data de corte usada.' })
  cutoffDate: string;

  @ApiProperty({ example: '42350.00' })
  @ResponseScale(MONEY_SCALE)
  total: Decimal;

  @ApiProperty({ type: [SnapshotClassValue] })
  byClass: SnapshotClassValue[];

  @ApiProperty({
    example: '2026-08-01T03:00:00.000Z',
    description:
      'Quando a linha foi gravada. Distante do mês de referência = veio ' +
      'de backfill, não do fechamento.',
  })
  capturedAt: Date;
}

export class CaptureSnapshotResult {
  @ApiProperty({ type: PatrimonySnapshotPoint })
  snapshot: PatrimonySnapshotPoint;

  @ApiProperty({
    example: true,
    description: 'false quando o mês já tinha snapshot.',
  })
  created: boolean;

  @ApiProperty({
    example: false,
    description:
      'true quando o valor mudou em relação ao que estava gravado — o ' +
      'ledger daquele mês foi alterado depois (import retroativo, evento ' +
      'corporativo lançado depois). O valor anterior vem em ' +
      '`previousTotal`.',
  })
  recalculated: boolean;

  @ApiPropertyOptional({ example: '41000.00' })
  @ResponseScale(MONEY_SCALE)
  previousTotal?: Decimal;

  @ApiPropertyOptional({
    example:
      'O ledger deste mês mudou, então os 2 meses seguintes que já têm snapshot também estão desatualizados. Reconstrua a série de patrimônio para regravar todos os meses de uma vez.',
    description:
      'Presente quando o recálculo deixou meses POSTERIORES obsoletos: uma ' +
      'operação retroativa entra na base de custo de todos os meses ' +
      'seguintes, não só do dela.',
  })
  staleMonthsWarning?: string;
}

export class BackfillResult {
  @ApiProperty({ example: 14 })
  monthsCaptured: number;

  @ApiProperty({ example: 3 })
  monthsRecalculated: number;

  @ApiProperty({ example: '2025-06-01', nullable: true })
  from: string | null;

  @ApiProperty({ example: '2026-07-01', nullable: true })
  to: string | null;

  @ApiProperty({ type: [PatrimonySnapshotPoint] })
  snapshots: PatrimonySnapshotPoint[];
}
