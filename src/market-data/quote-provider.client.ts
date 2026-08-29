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

  /**
   * Série diária de fechamentos e os eventos de desdobramento/grupamento
   * do período, do mais antigo ao mais novo.
   *
   * Mesma cascata de falha de `fetchQuote`, e pela mesma razão: 404 é
   * RESPOSTA (o provedor não conhece o papel) e devolve `null`; falha de
   * consulta ESTOURA, para que quem chama saiba a diferença entre "não
   * existe" e "não consegui perguntar".
   *
   * `period1`/`period2` são segundos, e o intervalo do Yahoo é
   * semiaberto no fim: por isso `to` entra com o dia inteiro somado. Sem
   * isso, pedir até 31/07 devolveria até 30/07 — a lacuna de um dia que o
   * fechamento de mês não pode ter.
   */
  async fetchDailyCloses(
    ticker: string,
    from: Date,
    to: Date,
  ): Promise<DailyCloseSeries | null> {
    const symbol = `${ticker.toUpperCase()}.SA`;
    const period1 = Math.floor(from.getTime() / 1000);
    const period2 = Math.floor(to.getTime() / 1000) + 86_400;
    const url =
      `${BASE_URL}/${encodeURIComponent(symbol)}` +
      `?interval=1d&period1=${period1}&period2=${period2}&events=split`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchImpl(url, {
        signal: controller.signal,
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

      return parseDailyCloses(ticker, await response.json());
    } catch (error) {
      this.logger.warn(
        `Falha ao buscar a série de ${ticker}: ${(error as Error).message}`,
      );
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

/** Um pregão: a data no fuso da BOLSA e o fechamento daquele dia. */
export interface DailyClose {
  /** `YYYY-MM-DD`, no fuso do pregão. Nunca UTC cru — ver `toExchangeDate`. */
  date: string;
  close: Decimal;
}

/**
 * Um desdobramento/grupamento DECLARADO pelo provedor.
 *
 * `from`/`to` na notação da B3 e do `Operation`: desdobramento 1:2 é
 * `from=1, to=2`; grupamento 10:1 é `from=10, to=1`. O Yahoo publica
 * `numerator`/`denominator` na direção inversa (quantas ações a pessoa
 * PASSA A TER por ação que tinha), e a conversão acontece aqui, uma vez,
 * em vez de em cada consumidor.
 */
export interface ProviderSplit {
  date: string;
  from: number;
  to: number;
  /** Como o provedor escreveu, para aparecer em log e em mensagem. */
  label: string;
}

/**
 * A série diária de um papel, com os eventos que o provedor declara.
 *
 * ---
 * OS FECHAMENTOS VÊM AJUSTADOS POR DESDOBRAMENTO, E ISSO NÃO É DETALHE
 *
 * `indicators.quote[0].close` já vem convertido para as ações de HOJE.
 * Medido contra o provedor real em 29/08/2026, no desdobramento 2:1 da
 * WEGE3 (28/04/2021): o fechamento de 27/04 sai 37,01 e o de 28/04 sai
 * 36,50 — sem o degrau de metade que o preço REAL do pregão teve.
 *
 * A consequência é direta para patrimônio a mercado numa data passada: a
 * quantidade vem do ledger, que está nas ações DAQUELA data, e o preço
 * viria nas ações de hoje. Multiplicar os dois valeria a posição pela
 * metade — errado, plausível na tela e sem nada denunciando. Quem for
 * usar `closes` numa data anterior a um split precisa de
 * `cumulativeSplitFactorAfter` (ver `utils/split-match.util.ts`).
 *
 * `adjclose` NÃO é a saída: ele ajusta também por DIVIDENDO, e patrimônio
 * a mercado é quantidade × preço negociado, não retorno total.
 *
 * ---
 * `splits` É LIDO, NUNCA INFERIDO DA SÉRIE
 *
 * Daria para desconfiar de um split olhando um degrau no preço — e seria
 * a mesma confusão que o `corporateEventHint` já declara: papel que caiu
 * 50% num dia produz o mesmo degrau. `events.splits` é o provedor
 * DECLARANDO o evento, com a razão exata. Verificado que chega: WEGE3
 * `2:1`, PRIO3 `5:1`, MGLU3 `1:10` (grupamento).
 */
export interface DailyCloseSeries {
  ticker: string;
  currency: string;
  /**
   * Primeiro pregão que o provedor conhece deste papel — e é o que separa
   * "o papel não existia nessa data" de "não temos histórico dessa data".
   *
   * As duas ausências produzem a MESMA lista vazia de fechamentos e pedem
   * respostas opostas: antes do IPO não há preço a buscar, e a posição
   * daquele mês tem que cair a custo com essa razão; depois dele, a
   * ausência é do provedor (deslistagem, troca de ticker) e a razão é
   * outra. Sem este campo, um ponto anterior ao IPO sairia com a razão
   * errada — informação pior que nenhuma, porque parece diagnóstico.
   *
   * `null` quando o provedor não declara. A distinção some junto, e a
   * razão devolvida passa a ser a genérica.
   */
  firstTradeDate: string | null;
  /** Em ordem cronológica. Dia sem fechamento é OMITIDO, nunca zerado. */
  closes: DailyClose[];
  splits: ProviderSplit[];
}

/**
 * A data do pregão, no fuso da BOLSA.
 *
 * O timestamp do Yahoo é o instante da ABERTURA (13:00 UTC num dia de
 * horário padrão brasileiro), e o `gmtoffset` da resposta é quem diz o
 * deslocamento — não uma constante nossa. Ele é EXIGIDO, e a ausência
 * estoura: adotar `-10800` por conta própria seria acertar hoje e errar
 * calado num horário de verão futuro, e o erro apareceria como um pregão
 * caindo no dia (e no MÊS) errado. Fechamento de mês é exatamente onde um
 * dia a menos muda o número.
 */
function toExchangeDate(seconds: number, gmtOffsetSeconds: number): string {
  return new Date((seconds + gmtOffsetSeconds) * 1000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Lê a série diária. Mesma regra do `parseQuote`: resposta fora da forma
 * esperada ESTOURA, e não vira série vazia — série vazia é indistinguível
 * de "o papel não negociou no período", e as duas exigem reações opostas.
 *
 * **Dia sem fechamento é OMITIDO da série, nunca preenchido.** É a mesma
 * regra do CDI: nada de repetir o último valor, tirar média ou zerar. Um
 * `null` no meio do array acontece (leilão, papel parado), e a saída é a
 * lacuna declarada pela ausência — quem consome sabe pedir o último
 * pregão ANTERIOR à data de corte, que é a leitura certa de qualquer jeito.
 */
export function parseDailyCloses(
  ticker: string,
  payload: unknown,
): DailyCloseSeries {
  const result = (
    payload as {
      chart?: {
        result?:
          | {
              meta?: ChartMeta & {
                gmtoffset?: unknown;
                firstTradeDate?: unknown;
              };
              timestamp?: unknown;
              events?: { splits?: unknown };
              indicators?: { quote?: { close?: unknown }[] };
            }[]
          | null;
      };
    }
  )?.chart?.result?.[0];

  if (!result?.meta) {
    throw new Error('resposta do provedor sem `chart.result[0].meta`');
  }

  const currency = result.meta.currency;
  if (currency !== EXPECTED_CURRENCY) {
    throw new Error(
      `série de ${ticker} veio em ${String(currency)}, não em BRL. O ` +
        'símbolo provavelmente resolveu para outro mercado, e não há câmbio ' +
        'neste sistema para converter.',
    );
  }

  const gmtOffset = result.meta.gmtoffset;
  if (typeof gmtOffset !== 'number' || !Number.isFinite(gmtOffset)) {
    throw new Error(
      `resposta de ${ticker} sem \`meta.gmtoffset\`: sem ele não dá para ` +
        'situar o pregão no dia certo. Ver `toExchangeDate`.',
    );
  }

  const firstTrade = result.meta.firstTradeDate;
  const firstTradeDate =
    typeof firstTrade === 'number' && Number.isFinite(firstTrade)
      ? toExchangeDate(firstTrade, gmtOffset)
      : null;

  const timestamps = result.timestamp;
  const closesRaw = result.indicators?.quote?.[0]?.close;

  // Período sem nenhum pregão (feriado prolongado, papel novo) é resposta
  // legítima e vem SEM `timestamp`. Série vazia, sem estouro.
  if (timestamps === undefined && closesRaw === undefined) {
    return {
      ticker,
      currency,
      firstTradeDate,
      closes: [],
      splits: parseSplits(result.events?.splits, gmtOffset),
    };
  }

  if (!Array.isArray(timestamps) || !Array.isArray(closesRaw)) {
    throw new Error(`série de ${ticker} sem \`timestamp\`/\`close\` em array`);
  }
  if (timestamps.length !== closesRaw.length) {
    throw new Error(
      `série de ${ticker} com ${timestamps.length} datas e ` +
        `${closesRaw.length} fechamentos: os dois arrays são posicionais e ` +
        'desalinhados dariam preço de um dia com a data de outro.',
    );
  }

  // `Array.isArray` sobre `unknown` estreita para `any[]`; estes dois
  // aliases mantêm cada elemento como `unknown` até ser conferido.
  const timestampList: unknown[] = timestamps;
  const closeList: unknown[] = closesRaw;

  const closes: DailyClose[] = [];
  let previousDate = '';

  for (let i = 0; i < timestampList.length; i += 1) {
    const seconds = timestampList[i];
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
      throw new Error(`série de ${ticker} com data inválida na posição ${i}`);
    }

    const date = toExchangeDate(seconds, gmtOffset);
    if (date <= previousDate) {
      throw new Error(
        `série de ${ticker} fora de ordem em ${date}: a ordem cronológica é ` +
          'premissa de quem lê a série, e reordenar em silêncio esconderia ' +
          'uma mudança no formato do provedor.',
      );
    }
    previousDate = date;

    const close = closeList[i];
    // Dia sem fechamento é OMITIDO. Ver o docblock.
    if (close === null || close === undefined) continue;

    if (typeof close !== 'number' || !Number.isFinite(close) || close <= 0) {
      throw new Error(
        `fechamento inválido de ${ticker} em ${date}: ${JSON.stringify(close)}`,
      );
    }

    closes.push({ date, close: new Decimal(close) });
  }

  return {
    ticker,
    currency,
    firstTradeDate,
    closes,
    splits: parseSplits(result.events?.splits, gmtOffset),
  };
}

/**
 * Lê `events.splits`. Papel sem evento no período vem sem a chave, e isso
 * é o caso NORMAL — lista vazia, não erro.
 *
 * A inversão de sentido acontece aqui: o Yahoo publica
 * `numerator`/`denominator` como "quantas ações passo a ter por ação que
 * tinha" (2:1 = desdobramento), e a B3 e o `Operation` escrevem
 * `from:to` (1:2 = desdobramento). Quem inverter isso troca desdobramento
 * por grupamento, então a conversão fica num lugar só.
 */
function parseSplits(raw: unknown, gmtOffsetSeconds: number): ProviderSplit[] {
  if (raw === null || raw === undefined) return [];
  if (typeof raw !== 'object') {
    throw new Error('`events.splits` não é um objeto');
  }

  const splits: ProviderSplit[] = [];

  for (const entry of Object.values(raw as Record<string, unknown>)) {
    const { date, numerator, denominator, splitRatio } = (entry ?? {}) as {
      date?: unknown;
      numerator?: unknown;
      denominator?: unknown;
      splitRatio?: unknown;
    };

    if (typeof date !== 'number' || !Number.isFinite(date)) {
      throw new Error('evento de split sem data utilizável');
    }
    if (
      typeof numerator !== 'number' ||
      typeof denominator !== 'number' ||
      !Number.isFinite(numerator) ||
      !Number.isFinite(denominator) ||
      numerator <= 0 ||
      denominator <= 0
    ) {
      throw new Error(
        'evento de split com razão inválida: ' +
          `${String(numerator)}/${String(denominator)}`,
      );
    }

    splits.push({
      date: toExchangeDate(date, gmtOffsetSeconds),
      // `from:to` da B3 — o inverso do `numerator:denominator` do Yahoo.
      from: denominator,
      to: numerator,
      label:
        typeof splitRatio === 'string'
          ? splitRatio
          : `${numerator}:${denominator}`,
    });
  }

  return splits.sort((a, b) => a.date.localeCompare(b.date));
}
