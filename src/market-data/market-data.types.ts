import Decimal from 'decimal.js';
import { MarketIndexType } from './entities/index-rate.entity';

/** Um dia útil de taxa, em percentual AO DIA (como a série 12 publica). */
export interface DailyRate {
  referenceDate: string;
  dailyRate: Decimal;
}

/**
 * Até onde a série cobre o período pedido — e o rótulo que explica isso
 * para quem for desenhar a tela.
 *
 * O rótulo VIAJA COM O DADO, no padrão do `answers`/`doesNotAnswer` do
 * snapshot de patrimônio: não dá para exibir um rendimento indexado sem
 * ter em mãos a informação de até quando ele foi de fato apurado. É o que
 * substitui a extrapolação — nada é inventado, e a lacuna é dita.
 */
export interface SeriesCoverage {
  indexType: MarketIndexType;
  /** Primeiro dia que acresce: a data da aplicação. */
  from: string;
  /**
   * Último dia que acresce: a VÉSPERA do resgate.
   *
   * O intervalo do CDI é semiaberto `[aplicação, resgate)` — o dia do
   * resgate não rende, e é isso que faz dois períodos emendados somarem
   * exatamente o período inteiro.
   */
  through: string;
  /** Último dia efetivamente publicado, ou null se não há série nenhuma. */
  coveredThrough: string | null;
  /** `coveredThrough` alcança `through` (ou só falta fim de semana). */
  complete: boolean;
  /** Dias úteis com taxa dentro do intervalo. Não é dias corridos. */
  businessDays: number;
  source: string;
  /** Frase pronta para a tela. Nunca some, nem quando está completo. */
  note: string;
}
