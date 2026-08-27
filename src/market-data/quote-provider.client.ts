import { Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';

export const QUOTE_SOURCE = 'YAHOO_CHART';

const BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';
const REQUEST_TIMEOUT_MS = 15_000;

/** Só BRL entra. Ver `AssetQuote.currency`. */
const EXPECTED_CURRENCY = 'BRL';

export interface FetchedQuote {
  ticker: string;
  price: Decimal;
  currency: string;
  quotedAt: Date;
}

type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

interface ChartMeta {
  currency?: unknown;
  symbol?: unknown;
  regularMarketPrice?: unknown;
  regularMarketTime?: unknown;
}

/**
 * Cotação de ação brasileira.
 *
 * ---
 * A ESCOLHA DA FONTE, E O QUE FOI DESCARTADO
 *
 * **`brapi.dev` foi testado e reprovado** (27/08/2026): sem token ele
 * responde para uma lista curta de papéis populares e devolve
 * `MISSING_TOKEN` (401) para o resto — inclusive para BDR (`AAPL34`).
 * Uma fonte que atende PETR4 e recusa metade da carteira é pior que uma
 * fonte que recusa tudo, porque o buraco aparece só quando o usuário
 * compra o papel errado.
 *
 * **Yahoo** responde a todos os casos testados: ação, BDR e ticker
 * inexistente (404 explícito). Não pede chave, não tem cota publicada e
 * declara `currency` e o pregão — é o que permite CONFERIR o mapeamento
 * em vez de confiar nele.
 *
 * O custo assumido: é endpoint NÃO OFICIAL, sem contrato. Pode mudar ou
 * sumir sem aviso, e o desenho inteiro deste módulo parte disso — por
 * isso preço ausente é um caminho tratado, não uma exceção.
 *
 * ZERO DEPENDÊNCIA NOVA: `fetch` nativo do Node 22, como o cliente do SGS.
 *
 * ---
 * O SUFIXO `.SA` É CONFERIDO, NÃO ASSUMIDO
 *
 * O símbolo da B3 no Yahoo é `TICKER.SA`. Anexar o sufixo é um palpite
 * razoável, mas palpite: um ticker que exista nos dois mercados
 * resolveria para o papel errado, e o preço viria em dólar. Por isso a
 * moeda é VERIFICADA na resposta e o que não for BRL é recusado — sem
 * câmbio no sistema, somar dólar a real seria erro grande, silencioso e
 * na direção otimista.
 */
@Injectable()
export class QuoteProviderClient {
  private readonly logger = new Logger(QuoteProviderClient.name);

  /** Trocado nos testes. Nenhum teste unitário deste projeto faz HTTP. */
  fetchImpl: FetchLike = (url, init) => fetch(url, init);

  /**
   * Busca a cotação de um ticker. Devolve `null` quando o provedor não
   * conhece o papel (404) — que é uma resposta, não uma falha.
   *
   * ESTOURA quando a falha é da CONSULTA (rede, timeout, 5xx, resposta
   * malformada, moeda errada). A distinção importa: "este ticker não tem
   * cotação" é definitivo e não adianta insistir; "não consegui perguntar"
   * é temporário. Quem chama trata os dois de forma diferente.
   */
  async fetchQuote(ticker: string): Promise<FetchedQuote | null> {
    const symbol = `${ticker.toUpperCase()}.SA`;
    const url = `${BASE_URL}/${encodeURIComponent(symbol)}?interval=1d&range=5d`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchImpl(url, {
        signal: controller.signal,
        // Sem User-Agent o Yahoo responde 429 com frequência.
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; aloca-api)' },
      });

      if (response.status === 404) {
        this.logger.warn(
          `Provedor não conhece o ticker ${ticker} (símbolo ${symbol}).`,
        );
        return null;
      }
      if (!response.ok) {
        throw new Error(`provedor respondeu HTTP ${response.status}`);
      }

      return parseQuote(ticker, await response.json());
    } catch (error) {
      this.logger.warn(`Falha ao cotar ${ticker}: ${(error as Error).message}`);
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

/**
 * Campo faltando ou moeda diferente de BRL ESTOURA, e não vira zero nem
 * `null` silencioso: os dois casos são "a resposta não é o que
 * esperávamos", e tratá-los como "sem cotação" esconderia um mapeamento
 * errado atrás do caminho normal de preço ausente.
 */
export function parseQuote(ticker: string, payload: unknown): FetchedQuote {
  const meta = (
    payload as { chart?: { result?: { meta?: ChartMeta }[] | null } }
  )?.chart?.result?.[0]?.meta;

  if (!meta) {
    throw new Error('resposta do provedor sem `chart.result[0].meta`');
  }

  const price = meta.regularMarketPrice;
  const currency = meta.currency;
  const quotedAtSeconds = meta.regularMarketTime;

  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    throw new Error(`preço inválido para ${ticker}: ${String(price)}`);
  }
  if (currency !== EXPECTED_CURRENCY) {
    throw new Error(
      `cotação de ${ticker} veio em ${String(currency)}, não em BRL. O ` +
        'símbolo provavelmente resolveu para outro mercado, e não há câmbio ' +
        'neste sistema para converter.',
    );
  }
  if (
    typeof quotedAtSeconds !== 'number' ||
    !Number.isFinite(quotedAtSeconds)
  ) {
    throw new Error(`data de negociação inválida para ${ticker}`);
  }

  return {
    ticker,
    price: new Decimal(price),
    currency,
    quotedAt: new Date(quotedAtSeconds * 1000),
  };
}
