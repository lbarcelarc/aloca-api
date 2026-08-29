import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, Matches } from 'class-validator';
import Decimal from 'decimal.js';
import { AssetClass } from '../../assets/entities/asset.entity';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';
import {
  PatrimonyBasis,
  SnapshotValuation,
} from '../entities/patrimony-snapshot.entity';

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

  @ApiProperty({
    enum: SnapshotValuation,
    example: SnapshotValuation.MISTA,
    description:
      'Como ESTA classe foi valorizada. MISTA quando parte das posições ' +
      'tem cotação e parte entrou a custo — o caso que um rótulo único no ' +
      'total não consegue expressar.',
  })
  valuation: SnapshotValuation;

  @ApiProperty({ example: 3, description: 'Posições que entraram a preço.' })
  pricedPositions: number;

  @ApiProperty({ example: 1, description: 'Posições que entraram a custo.' })
  positionsAtCost: number;
}

/**
 * DE QUE O TOTAL É FEITO, viajando no payload.
 *
 * Mesmo padrão do `answers`, e pela mesma razão: o total a mercado NUNCA é
 * só "a mercado". Renda fixa entra a modelo, e acao sem cotacao entra a
 * custo. Isso nao e defeito a esconder — e o que o numero significa.
 *
 * A série era o único lugar do projeto que apresentava total de patrimônio
 * SEM isto: o caminho vivo já declarava a composição, e o ponto gravado,
 * que é justamente o que fica, não declarava.
 */
export class SnapshotComposition {
  @ApiProperty({
    enum: SnapshotValuation,
    description:
      'O rótulo do ponto inteiro. Classe ZERADA não conta: uma carteira só ' +
      'de ações cotadas tem três linhas em zero, e deixá-las contar faria ' +
      'todo ponto sair MISTA.',
  })
  valuation: SnapshotValuation;

  @ApiProperty({ example: 3 })
  pricedPositions: number;

  @ApiProperty({ example: 1 })
  positionsAtCost: number;

  @ApiProperty({
    example: '2026-09-14',
    nullable: true,
    description:
      'De que data é o preço usado — a cotação mais VELHA, não a mais nova ' +
      '(a mais nova diria que o número é fresco quando metade dele não é). ' +
      'NÃO é a data de corte: capturar julho em 14 de setembro aplica o ' +
      'preço de 14/09 à quantidade de 31/07. Nulo em COST, que não usa ' +
      'preço, e nas linhas gravadas antes deste campo existir.',
  })
  priceAsOf: string | null;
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
      'Quanto eu aportei (para isso, a série a custo, basis COST) e nada antes do primeiro fechamento capturado: não há backfill de MARKET; 1 posição(ões) sem cotação entrou(aram) pelo CUSTO, então esta parte do total não é preço de mercado.',
    description:
      'A pergunta que este número NÃO responde. DERIVADA do ponto, não ' +
      'constante: um ponto inteiramente cotado e um com metade a custo ' +
      'diziam a mesma frase, e a segunda era falsa por omissão. Texto ' +
      'para RENDERIZAR — nunca casar com regex.',
  })
  doesNotAnswer: string;

  @ApiProperty({ example: '2026-07-31', description: 'Data de corte usada.' })
  cutoffDate: string;

  @ApiProperty({ example: '42350.00' })
  @ResponseScale(MONEY_SCALE)
  total: Decimal;

  @ApiProperty({ type: [SnapshotClassValue] })
  byClass: SnapshotClassValue[];

  @ApiProperty({ type: SnapshotComposition })
  composition: SnapshotComposition;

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

export class RemoveSnapshotParamsDto {
  @ApiProperty({
    example: '2026-07',
    description: 'Mês de referência do ponto a remover (YYYY-MM).',
  })
  @Matches(MONTH_REGEX, { message: 'month deve ser YYYY-MM' })
  month: string;
}

export class RemoveSnapshotQueryDto {
  @ApiPropertyOptional({
    enum: PatrimonyBasis,
    default: PatrimonyBasis.COST,
    description:
      'Qual série remover. O default é COST porque remover COST é ' +
      'reversível — o ledger reconstrói o ponto. Remover MARKET exige ' +
      'nomear a base, porque na maior parte dos casos é PERDA DEFINITIVA: ' +
      'o preço daquele fechamento não é recuperável.',
  })
  @IsOptional()
  @IsEnum(PatrimonyBasis)
  basis?: PatrimonyBasis;
}

/**
 * O que foi removido, e se dá para ter de volta.
 *
 * O ponto removido SAI NA RESPOSTA em vez de a rota responder 204 vazio, e
 * a razão é a mesma que torna esta rota necessária: para MARKET, esta
 * resposta é o ÚNICO registro que vai sobrar do número apagado. Um 204
 * levaria embora um valor irreproduzível sem deixar rastro nenhum, nem
 * para conferir se o mês certo foi apagado.
 */
export class RemoveSnapshotResult {
  @ApiProperty({
    type: PatrimonySnapshotPoint,
    description: 'O ponto como ele estava antes de ser removido.',
  })
  removed: PatrimonySnapshotPoint;

  @ApiProperty({ example: 4, description: 'Linhas apagadas (uma por classe).' })
  rowsRemoved: number;

  @ApiProperty({
    example: false,
    description:
      'Se este ponto pode ser gerado de novo. COST sempre pode (é função ' +
      'do ledger); MARKET só quando o mês é o que acabou de fechar.',
  })
  recapturable: boolean;

  @ApiProperty({
    example:
      'Este ponto não pode ser recapturado: a série a mercado só é capturável no mês que acabou de fechar, porque o sistema conhece apenas o preço de hoje.',
    description:
      'A consequência da remoção, escrita por extenso. Viaja no payload ' +
      'pela mesma razão que `answers`: a tela não pode ter que inferir se ' +
      'o usuário acabou de perder um número para sempre.',
  })
  consequence: string;
}
