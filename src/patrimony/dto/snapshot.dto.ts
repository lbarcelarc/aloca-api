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
  SnapshotPriceSource,
  SnapshotValuation,
} from '../entities/patrimony-snapshot.entity';
import { PriceHistoryGap } from '../../market-data/price-history.service';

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

/**
 * O `basis` do backfill, e ele é OPCIONAL com default COST de propósito:
 * a rota existia sem corpo nenhum, e um campo novo obrigatório quebraria o
 * `aloca-web` no ar — a regra que vale desde o Bloco 3c.
 */
export class BackfillDto {
  @ApiPropertyOptional({
    enum: PatrimonyBasis,
    default: PatrimonyBasis.COST,
    description:
      'COST reconstrói do ledger. MARKET reconstrói do FECHAMENTO de cada ' +
      'mês, buscado no provedor de preço — e é recusado com 409 quando o ' +
      'ledger está defasado de um evento corporativo que a bolsa registrou.',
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
 * A DECOMPOSIÇÃO DO MÊS: `G = V_fim − V_início − F`.
 *
 * A série a mercado sobe por dois motivos que não se parecem em nada — o
 * dono aportou, ou o patrimônio rendeu — e a curva mostra os dois somados.
 * `netFlow` é o dinheiro que atravessou a fronteira da carteira no mês, e
 * tirá-lo da variação é o que sobra de GANHO.
 *
 * ---
 * O GANHO É RECUSADO QUANDO A COMPOSIÇÃO MUDOU, E ISSO NÃO É CONSERVADORISMO
 *
 * Se em julho a PETR4 entrou a CUSTO e em agosto entrou COTADA, a diferença
 * entre os dois pontos contém a chegada da cotação — valorização fabricada
 * pela troca de base, não ganho. O mesmo vale para um mês CAPTURADO ao lado
 * de um reconstruído: os dois preços são de dias diferentes por natureza.
 *
 * Nesses casos `value` vem `null` com a razão escrita. Número errado com
 * cara de rendimento é o pior desfecho possível numa tela de patrimônio —
 * pior que campo vazio, que ao menos se percebe.
 *
 * ---
 * O QUE ESTA DECOMPOSIÇÃO NÃO VÊ
 *
 * `doesNotAnswer` sai em TODO ponto, inclusive nos que têm ganho: **o
 * provento não é modelado como saída de caixa**, então na data-ex o preço
 * cai, a posição não muda e `G` fica menor exatamente pelo valor do
 * dividendo. No Brasil isso é quase toda carteira, e o silêncio aqui faria
 * a carteira de dividendos parecer a que menos rende.
 */
export class SnapshotMonthlyGain {
  @ApiProperty({ example: '2026-06-01', nullable: true })
  previousMonth: string | null;

  @ApiProperty({ example: '10000.00', nullable: true })
  @ResponseScale(MONEY_SCALE)
  startValue: Decimal | null;

  @ApiProperty({ example: '11500.00' })
  @ResponseScale(MONEY_SCALE)
  endValue: Decimal;

  @ApiProperty({
    example: '1000.00',
    description:
      'Dinheiro que ENTROU na carteira menos o que saiu, no mês. Compra ' +
      'entra com as taxas somadas; venda sai com elas subtraídas — é o ' +
      'financeiro efetivo, não a base de custo.',
  })
  @ResponseScale(MONEY_SCALE)
  netFlow: Decimal;

  @ApiProperty({
    example: '500.00',
    nullable: true,
    description: 'O ganho. `null` quando a comparação não é honesta.',
  })
  @ResponseScale(MONEY_SCALE)
  value: Decimal | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Por que o ganho não foi calculado. Frase pronta para a tela; nula ' +
      'quando `value` existe.',
  })
  refusedBecause: string | null;

  @ApiProperty({
    example: '0.92',
    nullable: true,
    description:
      'RENTABILIDADE do mês, em porcentagem — o ganho sobre o capital médio ' +
      'investido (Modified Dietz, ponderado pelo DIA de cada aporte e ' +
      'resgate). `null` quando `value` é nulo (herda as quatro recusas do ' +
      'ganho) OU quando o capital ficou exposto pouco tempo, e aí a razão ' +
      'está em `percentRefusedBecause`.',
  })
  @ResponseScale(2)
  percent: Decimal | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Por que a PORCENTAGEM não foi calculada, quando o ganho em reais foi. ' +
      'É um estado próprio: `value` presente com `percent` nulo significa ' +
      'que o ganho é verdadeiro e a taxa não é apurável — não que o mês ' +
      'falhou. Nulo quando `percent` existe, e também quando o próprio ' +
      'ganho foi recusado (aí a razão está em `refusedBecause`).',
  })
  percentRefusedBecause: string | null;

  @ApiProperty({
    example:
      'O ganho já desconta 2 proventos registrados neste mês, somando R$ 180.00 — mas só o que foi registrado: dividendo ou JCP que você não lançou continua saindo da carteira sem ser contado, e faz o ganho parecer menor do que foi.',
    description:
      'Os vazamentos conhecidos desta conta. SEMPRE presente, inclusive ' +
      'quando há ganho. Desde o Bloco 4b o provento LANÇADO é descontado, ' +
      'então esta frase mudou de texto: ela agora diz quantos entraram no ' +
      'mês e admite que o não lançado continua vazando. O texto varia mês ' +
      'a mês — renderize como veio, nunca compare com uma constante.',
  })
  doesNotAnswer: string;

  @ApiProperty({
    type: () => GainBenchmark,
    nullable: true,
    description:
      'A comparação contra o CDI. **`null` inteiro quando a rentabilidade ' +
      'não saiu** — e isso é a regra, não um detalhe: sem taxa não há o que ' +
      'comparar, e a razão já está em `percentRefusedBecause` ou em ' +
      '`refusedBecause`. Um objeto presente com tudo nulo faria a tela ' +
      'escrever a mesma frase duas vezes.',
  })
  benchmark: GainBenchmark | null;
}

/**
 * A CARTEIRA CONTRA O CDI — e as três coisas que a resposta precisa carregar
 * para o número não mentir.
 *
 * ---
 * 1. O RECORTE VEM COMO TEXTO (`scopeLabel`)
 *
 * A tela NÃO escreve "sobre a carteira toda". Se escrevesse, continuaria
 * afirmando o recorte antigo no dia em que ele mudasse — e o defeito seria
 * MUDO, porque o número segue renderizando do mesmo jeito. É a mesma regra do
 * `answers`: quem sabe o recorte é quem calcula. Hoje o recorte é um só
 * (carteira inteira) e ainda assim o rótulo viaja, porque um campo que só
 * nasce quando é preciso nasce tarde.
 *
 * ---
 * 2. O ÍNDICE SAI JUNTO (`indexPercent`)
 *
 * "88% do CDI" sozinho é um número que ninguém consegue conferir. Com
 * `0,92% contra 1,05% do CDI` ao lado, a conta é visível — e o leitor vê
 * também o tamanho do mês, que é o que separa um mau mês da carteira de um
 * mês em que o CDI correu.
 *
 * ---
 * 3. O VIÉS DO PROVENTO É PIOR AQUI (`doesNotAnswer`)
 *
 * E de forma ENVIESADA, não aleatória: **o CDI não tem data-ex e a carteira
 * tem.** Provento não lançado sai da carteira sem ser contado, então a
 * carteira de dividendos reporta sistematicamente MENOS do CDI do que rendeu,
 * sempre no mesmo sentido. No ganho em reais o viés já existia; numa razão
 * contra um benchmark que não sofre dele, o erro anda todo para um lado só.
 *
 * A frase também nomeia, em reais, a fatia de renda fixa dentro do que está
 * sendo comparado — ver `benchmark.util.ts` para por que ela é dita sempre e
 * por que acima da maioria o número não sai.
 */
export class GainBenchmark {
  @ApiProperty({ example: 'CDI' })
  index: 'CDI';

  @ApiProperty({
    example: 'a carteira inteira, renda fixa incluída',
    description:
      'O RECORTE comparado, em texto pronto para a tela. Renderize; não ' +
      'escreva o seu.',
  })
  scopeLabel: string;

  @ApiProperty({
    example: '1.05',
    nullable: true,
    description:
      'Quanto o CDI rendeu no mês, em porcentagem. `null` junto com ' +
      '`percentOfIndex` — é o denominador.',
  })
  @ResponseScale(2)
  indexPercent: Decimal | null;

  @ApiProperty({
    example: '87.62',
    nullable: true,
    description:
      'A carteira em porcentagem do CDI. **Passa de 100 quando bate o ' +
      'índice, e é negativa quando a carteira perdeu num mês em que o CDI ' +
      'rendeu** — nenhum dos dois é erro, e nada é travado. `null` com a ' +
      'razão em `refusedBecause`.',
  })
  @ResponseScale(2)
  percentOfIndex: Decimal | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Por que a comparação não saiu. Frase pronta; nula quando ' +
      '`percentOfIndex` existe.',
  })
  refusedBecause: string | null;

  @ApiProperty({
    example:
      'R$ 7.163,46 dos R$ 19.163,46 comparados estão em renda fixa, e a parte indexada ao CDI tende a reportar a própria taxa contratada. E o CDI não tem data-ex: provento que você não lançou sai da carteira sem ser contado, então esta comparação puxa para baixo, sempre no mesmo sentido.',
    description:
      'O que esta comparação NÃO responde. SEMPRE presente, inclusive ' +
      'quando o número saiu — o viés não aparece só na falha. Texto para ' +
      'RENDERIZAR, nunca casar com regex.',
  })
  doesNotAnswer: string;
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

  @ApiPropertyOptional({
    type: SnapshotMonthlyGain,
    description:
      'A decomposição do mês. SÓ em basis MARKET: numa série a custo a ' +
      'variação É o aporte, e chamar isso de ganho seria a confusão que a ' +
      'separação das duas bases existe para impedir.',
  })
  monthlyGain?: SnapshotMonthlyGain;

  @ApiProperty({
    enum: SnapshotPriceSource,
    nullable: true,
    example: SnapshotPriceSource.HISTORICAL_SERIES,
    description:
      'De ONDE veio o preço. HISTORICAL_SERIES é o fechamento do próprio ' +
      'mês (reconstrução); CAPTURE é o preço corrente do dia em que a ' +
      'linha foi escrita, e só existe em pontos gravados antes de a ' +
      'reconstrução existir. Nulo em COST, que não usa preço. Um ponto ' +
      'CAPTURE ao lado de pontos HISTORICAL_SERIES não é comparável com ' +
      'eles com o mesmo rigor — é essa a informação.',
  })
  priceSource: SnapshotPriceSource | null;

  @ApiProperty({
    example: '2026-08-01T03:00:00.000Z',
    description:
      'Quando a linha foi gravada. Distante do mês de referência = veio ' +
      'de backfill, não do fechamento.',
  })
  capturedAt: Date;
}

/**
 * Um papel que não pôde ser precificado, com a razão.
 *
 * O HISTÓRICO É OPORTUNISTA: papel deslistado, ticker trocado ou provedor
 * fora do ar somem do preço, e a posição entra pelo CUSTO — nunca em zero,
 * nunca sumindo da soma. Sem esta lista, o ponto pareceria inteiramente a
 * mercado, que é o silêncio que este projeto recusa desde o Bloco 3.
 *
 * As razões não são intercambiáveis: `NOT_LISTED_YET` (o papel não existia
 * naquele mês) não pede providência nenhuma, enquanto `NO_HISTORY` e
 * `UNKNOWN_TICKER` pedem conferir o cadastro do ticker, e
 * `PROVIDER_UNAVAILABLE` só pede tentar de novo.
 */
export class SnapshotHistoryGap implements PriceHistoryGap {
  @ApiProperty({ example: 'WEGE3' })
  ticker: string;

  @ApiProperty({
    example: 'NOT_LISTED_YET',
    description:
      'NOT_LISTED_YET | NO_HISTORY | UNKNOWN_TICKER | PROVIDER_UNAVAILABLE',
  })
  reason: PriceHistoryGap['reason'];

  @ApiProperty({
    example:
      'WEGE3 ainda não era negociado em 2019-03-31 — a primeira negociação conhecida é 2021-06-15. A posição deste mês entra pelo custo, e não há o que corrigir.',
    description: 'Frase pronta para a tela. Nunca casar com regex.',
  })
  note: string;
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
    type: [SnapshotHistoryGap],
    description:
      'Papéis que entraram a CUSTO neste ponto por falta de preço na data, ' +
      'com a razão de cada um. Ausente quando todos foram precificados.',
  })
  historyGaps?: SnapshotHistoryGap[];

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

  @ApiPropertyOptional({
    type: [SnapshotHistoryGap],
    description:
      'Papéis sem preço em algum mês da série, deduplicados por papel e ' +
      'razão — um papel deslistado aparece em todos os meses, e repetir a ' +
      'lacuna esconderia as outras.',
  })
  historyGaps?: SnapshotHistoryGap[];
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
      'Qual série remover. O default é COST porque é a série mais pedida ' +
      'e a mais barata de refazer (só o ledger). Remover MARKET exige ' +
      'nomear a base: ela também se reconstrói, mas depende de o provedor ' +
      'externo ainda ter o histórico daquele papel.',
  })
  @IsOptional()
  @IsEnum(PatrimonyBasis)
  basis?: PatrimonyBasis;
}

/**
 * O que foi removido, e se dá para ter de volta.
 *
 * O ponto removido SAI NA RESPOSTA em vez de a rota responder 204 vazio, e
 * a razão sobreviveu à reconstrução: MARKET volta do provedor, e o
 * provedor pode não ter mais o papel. Nesse caso esta resposta é o ÚNICO
 * registro do número apagado — um 204 o levaria embora sem deixar nem como
 * conferir se o mês certo foi removido.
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
    example: true,
    description:
      'Se este ponto pode ser gerado de novo. Hoje as duas séries podem: ' +
      'COST do ledger, MARKET do fechamento histórico. O que difere é a ' +
      'DEPENDÊNCIA, e ela está escrita em `consequence` — MARKET depende ' +
      'de um provedor externo que pode não ter mais o papel.',
  })
  recapturable: boolean;

  @ApiProperty({
    example:
      'Este ponto é reconstruível a partir do fechamento daquele mês. A ressalva é a fonte: o preço vem de um provedor externo, que pode não ter mais o histórico daquele papel.',
    description:
      'A consequência da remoção, escrita por extenso. Viaja no payload ' +
      'pela mesma razão que `answers`: a tela não pode ter que inferir se ' +
      'o usuário acabou de perder um número para sempre.',
  })
  consequence: string;
}

/**
 * O ganho do último mês da série a mercado, com o mês a que ele se refere.
 *
 * O mês vem JUNTO porque o último ponto pode não ser o mês passado: a série
 * a mercado é reconstruída sob demanda, e quem não reconstruiu há três meses
 * tem o último ponto três meses atrás. Uma tela que mostrasse o ganho sem
 * dizer de quando ele é afirmaria "seu mês rendeu X" sobre um mês que já
 * passou — e o número estaria certo com a frase errada.
 */
export class LatestMarketGain {
  @ApiProperty({ example: '2026-07-01' })
  referenceMonth: string;

  @ApiProperty({ type: SnapshotMonthlyGain })
  gain: SnapshotMonthlyGain;
}
