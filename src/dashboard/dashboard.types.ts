import type { LatestMarketGain } from '../patrimony/dto/snapshot.dto';
import { AssetClass } from '../assets/entities/asset.entity';

export interface DashboardCompositionItem {
  assetClass: AssetClass;
  value: string;
  percentage: string;
  /** MISTA quando a classe tem papel cotado e papel sem cotação. */
  valuation: 'MARKET' | 'COST' | 'MODEL' | 'MISTA';
}

/**
 * DE QUE É FEITO o `totalPatrimony`.
 *
 * Viaja no payload no padrão do `answers` do snapshot, e não na
 * documentação, para que não dê para desenhar o número herói sem ter em
 * mãos o que ele significa. O total é sempre uma mistura — ações a preço,
 * ações sem cotação a custo, renda fixa a modelo — e a tela precisa poder
 * dizer isso em vez de apresentar tudo como "valor de mercado".
 */
export interface DashboardPatrimonyComposition {
  pricedPositions: number;
  positionsAtCost: number;
  fixedIncome: 'MODEL';
  oldestPriceAsOf: string | null;
  answers: string;
  doesNotAnswer: string;
}

export interface DashboardTaxSummary {
  referenceMonth: string;
  totalTaxDueViaDarf: string;
  totalIrWithheldAtSource: string;
  darfDueDate: string;
}

/**
 * Resposta PLANA, sem o invólucro `data` que o antigo
 * `GET /ai-insights/summary` usava. Lá o aninhamento existia para separar os
 * números do irmão `insight` (texto do LLM); aqui não há irmão, e manter o
 * invólucro seria herdar um formato cuja causa deixou de existir.
 */
export interface DashboardSummary {
  totalPatrimony: string;
  /** `MARKET`: ações a preço quando há cotação. Ver `patrimonyComposition`. */
  patrimonyBasis: 'COST' | 'MARKET';
  /** ADITIVO: de que o `totalPatrimony` é feito. */
  patrimonyComposition: DashboardPatrimonyComposition;
  compositionByClass: DashboardCompositionItem[];
  /** null quando a apuração do mês anterior falhou — ver DashboardService. */
  taxLastMonth: DashboardTaxSummary | null;
  /**
   * ADITIVO: null quando não há nada a avisar, que é o caso sempre que não
   * existe aplicação indexada ao CDI.
   *
   * Preenchido quando alguma aplicação indexada não pôde ser apurada até
   * hoje — série do Banco Central ainda não publicada na ponta, ou fora do
   * ar. O `totalPatrimony` continua sendo um número real (o apurado até
   * onde a série alcança, nunca zero e nunca estimado), e este campo é o
   * que impede que ele seja lido como definitivo.
   */
  fixedIncomeCoverageWarning: string | null;
  /**
   * ADITIVO: o ganho do ÚLTIMO mês da série a mercado, ou `null` quando não
   * existe série a mercado nenhuma — o estado de quem ainda não reconstruiu
   * o histórico, e não um erro.
   *
   * ⚠️ **VEM PRONTO DA API, e a tela não pode recalculá-lo.** O mesmo número
   * aparece no gráfico da série; se a Início o derivasse do último ponto por
   * conta própria, passaria a reproduzir aqui a regra de "qual é o último" e
   * as quatro recusas continuariam vivendo só do outro lado.
   *
   * ⚠️ **`gain.value` pode ser `null` COM o bloco presente.** Isso não é
   * ausência de dado: é recusa, e `gain.refusedBecause` traz a frase pronta.
   * As quatro razões — composição mudou entre os pontos, o contador de
   * posições sem cotação saiu do zero, um mês é captura contra reconstruído,
   * e o mês anterior falta — existem porque sem elas o número seria
   * valorização FABRICADA pela chegada da cotação.
   *
   * `gain.doesNotAnswer` sai SEMPRE, inclusive quando há ganho: provento não
   * é modelado como saída de caixa, então na data-ex o preço cai, a posição
   * não muda e o ganho sai menor exatamente pelo valor do dividendo. No
   * Brasil isso é quase toda carteira.
   *
   * NÃO acompanha porcentagem, de propósito: a razão entre início e fim é
   * rentabilidade, que é cálculo financeiro e tem os mesmos vazamentos
   * escondidos atrás de um número que parece exato.
   */
  monthlyGain: LatestMarketGain | null;
  generatedAt: string;
}
