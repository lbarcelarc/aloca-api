import { Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import {
  DailyCloseSeries,
  ProviderSplit,
  QuoteProviderClient,
} from './quote-provider.client';
import { cumulativeSplitFactorAfter } from './utils/split-match.util';
import { dataBr } from '../common/text/pt-br';

/** Por que um papel não tem preço NAQUELA data de corte. */
export enum PriceHistoryGapReason {
  /**
   * O papel ainda não era negociado na data — a primeira negociação
   * conhecida é POSTERIOR ao corte.
   *
   * Não é lacuna: é ausência correta, e a posição daquele mês entra a
   * custo por uma razão que não pede providência nenhuma.
   */
  NOT_LISTED_YET = 'NOT_LISTED_YET',
  /** O papel já existia e mesmo assim não há fechamento até o corte. */
  NO_HISTORY = 'NO_HISTORY',
  /** O provedor não conhece o símbolo (404). */
  UNKNOWN_TICKER = 'UNKNOWN_TICKER',
  /** A consulta falhou (rede, 5xx, formato). Temporário, ao contrário dos outros. */
  PROVIDER_UNAVAILABLE = 'PROVIDER_UNAVAILABLE',
}

export interface PriceHistoryGap {
  ticker: string;
  reason: PriceHistoryGapReason;
  /** Frase pronta para a tela. Nunca casar com regex. */
  note: string;
}

export type PriceLookup =
  | { found: true; price: Decimal; priceAsOf: string }
  | ({ found: false } & PriceHistoryGap);

/** De quando em diante o papel interessa: a data da primeira operação dele. */
export interface TickerHistoryRequest {
  ticker: string;
  since: string;
}

/**
 * O que foi possível baixar, pronto para ser consultado data a data.
 *
 * Existe como objeto, e não como um `Map` solto, porque o backfill percorre
 * DEZENAS de meses sobre os MESMOS papéis: baixar por mês seria uma
 * consulta por (papel × mês) contra um provedor não oficial e de graça — a
 * forma mais rápida de ser bloqueado. Baixa-se uma vez por papel, do
 * primeiro negócio até hoje, e cada mês é uma leitura em memória.
 */
export class PriceHistory {
  constructor(
    private readonly series: Map<string, DailyCloseSeries>,
    /** Falhas de nível de PAPEL (404, provedor fora), que não dependem do corte. */
    readonly failures: PriceHistoryGap[],
  ) {}

  /**
   * O preço NEGOCIADO na data de corte (ou no último pregão anterior a
   * ela), já desfeito o ajuste do provedor.
   *
   * ---
   * O ÚLTIMO PREGÃO ANTERIOR, E NÃO "O PREGÃO DO DIA"
   *
   * 31 de julho pode ser sábado. Exigir fechamento exatamente na data de
   * corte faria o mês inteiro cair a custo por causa do calendário, e o
   * ponto sairia errado num mês em que não faltava informação nenhuma. O
   * preço que vale para o fechamento é o do último pregão até ali — e
   * `priceAsOf` diz qual foi, então a aproximação nunca é silenciosa.
   *
   * ---
   * O AJUSTE É DESFEITO AQUI, E ESSE É O PONTO DELICADO
   *
   * Os fechamentos do provedor estão nas ações de HOJE. A quantidade que o
   * ledger tinha na data de corte está nas ações DAQUELA data. O fator
   * multiplica os splits ESTRITAMENTE POSTERIORES ao corte — incluir o do
   * próprio dia aplicaria o ajuste duas vezes, e o erro seria de 100% num
   * ponto só da série.
   */
  priceAt(ticker: string, cutoff: string): PriceLookup {
    const key = ticker.toUpperCase();
    const failure = this.failures.find((gap) => gap.ticker === key);
    if (failure) return { found: false, ...failure };

    const series = this.series.get(key);
    if (!series) {
      return {
        found: false,
        ticker: key,
        reason: PriceHistoryGapReason.NO_HISTORY,
        note: `Não há histórico de preço de ${key} até ${dataBr(cutoff)}.`,
      };
    }

    // Pré-IPO é decidido POR CORTE, não por papel: um papel listado em
    // 2021 não tem preço em 2019 e tem em 2022. Por isso esta checagem
    // mora aqui e não em `failures`.
    if (series.firstTradeDate && cutoff < series.firstTradeDate) {
      return {
        found: false,
        ticker: key,
        reason: PriceHistoryGapReason.NOT_LISTED_YET,
        note:
          `${key} ainda não era negociado em ${dataBr(cutoff)} — a primeira ` +
          `negociação conhecida é ${dataBr(series.firstTradeDate)}. A posição deste ` +
          'mês entra pelo custo, e não há preço anterior a buscar. Se o ' +
          'papel trocou de ticker, o histórico de antes está sob o ticker ' +
          'antigo.',
      };
    }

    let chosen: { date: string; close: Decimal } | null = null;
    for (const day of series.closes) {
      if (day.date > cutoff) break;
      chosen = day;
    }

    if (!chosen) {
      return {
        found: false,
        ticker: key,
        reason: PriceHistoryGapReason.NO_HISTORY,
        note:
          `Não há fechamento de ${key} até ${dataBr(cutoff)}, embora o papel já ` +
          'existisse. O provedor pode ter deixado de publicar o papel ' +
          '(deslistagem, troca de ticker). A posição entra pelo custo.',
      };
    }

    const factor = cumulativeSplitFactorAfter(cutoff, series.splits);
    return {
      found: true,
      price: chosen.close.times(factor),
      priceAsOf: chosen.date,
    };
  }

  /**
   * Os desdobramentos que o provedor declara para o papel a partir da
   * primeira operação dele.
   *
   * O recorte é do CHAMADOR e vem de `since` (a data da primeira operação
   * daquele par): evento anterior à primeira compra não é lacuna do ledger,
   * e tratá-lo como lacuna travaria um backfill legítimo sem que houvesse
   * nada a lançar.
   */
  splitsSince(ticker: string, since: string): ProviderSplit[] {
    const series = this.series.get(ticker.toUpperCase());
    if (!series) return [];
    return series.splits.filter((split) => split.date > since);
  }
}

/**
 * Baixa a série histórica de fechamentos dos papéis da carteira.
 *
 * ---
 * O HISTÓRICO É OPORTUNISTA, E ISSO É DECISÃO
 *
 * Nada aqui é persistido: o que o provedor não entregar hoje simplesmente
 * não entra no ponto, e a posição cai a custo com a razão declarada. Papel
 * deslistado, ticker trocado ou provedor fora do ar somem do preço e
 * aparecem no payload — nunca em silêncio e nunca em zero, que é a regra
 * que governa o `QuoteService` e vale igual aqui.
 *
 * A alternativa seria uma tabela de fechamentos diários, e ela não foi
 * escolhida agora por uma razão simples: sem ela, o pior caso é uma
 * reconstrução mais pobre num dia ruim, e reconstruir de novo conserta.
 * Com ela, o pior caso é uma tabela crescendo todo dia para todo papel no
 * free tier. Se um dia o histórico do provedor encurtar de verdade, a
 * decisão se inverte — e aí é migration, não ajuste.
 *
 * ---
 * UM PAPEL QUE FALHA NÃO DERRUBA OS OUTROS
 *
 * Cada série é uma consulta independente. Uma carteira não pode perder o
 * histórico inteiro porque um papel foi deslistado — mesma escolha do
 * `QuoteService.refresh`.
 */
@Injectable()
export class PriceHistoryService {
  private readonly logger = new Logger(PriceHistoryService.name);

  constructor(private readonly provider: QuoteProviderClient) {}

  /**
   * `through` é HOJE, não a data de corte, e a diferença não é
   * arbitrária: um desdobramento POSTERIOR ao corte também ajusta os
   * fechamentos anteriores a ele. Buscar só até o corte esconderia
   * justamente o split que precisa ser desfeito, e o ponto sairia pela
   * metade sem nada acusando.
   */
  async load(
    requests: TickerHistoryRequest[],
    through: Date,
  ): Promise<PriceHistory> {
    const byTicker = new Map<string, string>();
    for (const request of requests) {
      const key = request.ticker.toUpperCase();
      const current = byTicker.get(key);
      if (!current || request.since < current) byTicker.set(key, request.since);
    }

    const series = new Map<string, DailyCloseSeries>();
    const failures: PriceHistoryGap[] = [];

    await Promise.all(
      [...byTicker.entries()].map(async ([ticker, since]) => {
        try {
          const result = await this.provider.fetchDailyCloses(
            ticker,
            new Date(`${since}T00:00:00Z`),
            through,
          );
          if (!result) {
            failures.push({
              ticker,
              reason: PriceHistoryGapReason.UNKNOWN_TICKER,
              note:
                `O provedor não conhece ${ticker}. As posições deste papel ` +
                'entram pelo custo — o ticker pode ter mudado.',
            });
            return;
          }
          series.set(ticker, result);
        } catch (error) {
          this.logger.warn(
            `Histórico de ${ticker} indisponível: ${(error as Error).message}`,
          );
          failures.push({
            ticker,
            reason: PriceHistoryGapReason.PROVIDER_UNAVAILABLE,
            note:
              `Não foi possível consultar o histórico de ${ticker} agora. ` +
              'As posições deste papel entram pelo custo; reconstruir de ' +
              'novo mais tarde deve resolver.',
          });
        }
      }),
    );

    return new PriceHistory(series, failures);
  }
}
