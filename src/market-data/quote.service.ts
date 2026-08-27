import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { AssetQuote } from './entities/asset-quote.entity';
import { QuoteProviderClient, QUOTE_SOURCE } from './quote-provider.client';

/**
 * Por quanto tempo a última cotação é considerada fresca o bastante para
 * não perguntar de novo.
 *
 * 15 minutos: preço de ação muda o tempo todo, mas uma tela de patrimônio
 * não é um home broker — e o provedor é de graça e não oficial, então
 * bater nele a cada carregamento de dashboard é a forma mais rápida de ser
 * bloqueado. O TTL nunca inventa preço: passado o prazo, ou vem preço novo
 * ou continua valendo o velho COM a data dele à vista.
 */
const QUOTE_TTL_MS = 15 * 60 * 1000;

/** Uma cotação servida, com a idade dela junto. */
export interface Quote {
  ticker: string;
  price: Decimal;
  quotedAt: Date;
  source: string;
}

/**
 * Cotação de ação brasileira, com preenchimento preguiçoso: quem precisa
 * de preço pede, e o que estiver velho é buscado na hora.
 *
 * ---
 * PREÇO AUSENTE NUNCA VIRA ZERO, E NUNCA SOME COM A LINHA
 *
 * É a regra que governa este arquivo inteiro. A POSIÇÃO É FATO DO LEDGER:
 * ela existe porque houve compra, e continua existindo se o Yahoo estiver
 * fora do ar, se o ticker for desconhecido ou se o papel tiver sido
 * deslistado. O que falta nesses casos é o PREÇO, não a posição.
 *
 * Por isso este serviço nunca estoura para quem chama e nunca devolve
 * zero: devolve um mapa com o que CONSEGUIU cotar. Quem não estiver no
 * mapa é uma linha que sai a custo, declarada como tal — ver
 * `PortfolioService.listPositions`.
 *
 * Zero seria o pior desfecho possível: é um número plausível numa tela, o
 * patrimônio encolheria sem nada ter sido vendido, e nenhum total
 * denunciaria.
 *
 * ---
 * DIFERENTE DO CDI, E A DIFERENÇA DECIDE O DESENHO
 *
 * A série do CDI é pública e eterna: apagar a tabela custa uma chamada
 * HTTP. Preço de mercado de uma data passada é IRREPRODUZÍVEL — ninguém
 * devolve o preço de ontem depois que o provedor sumir. Por isso o CDI
 * pode recusar com 503 quando não tem nada (o dado volta depois), e aqui a
 * ausência é permanente: o certo é seguir com o que existe e DIZER.
 */
@Injectable()
export class QuoteService {
  private readonly logger = new Logger(QuoteService.name);

  constructor(
    @InjectRepository(AssetQuote)
    private readonly quotes: Repository<AssetQuote>,
    private readonly provider: QuoteProviderClient,
  ) {}

  /**
   * Cotações dos tickers pedidos, indexadas por ticker.
   *
   * Ticker ausente do resultado significa "não temos preço para este" — e
   * é responsabilidade de quem chama transformar isso em linha a custo
   * declarada, nunca em zero.
   */
  async getQuotes(tickers: string[]): Promise<Map<string, Quote>> {
    const wanted = [...new Set(tickers.map((t) => t.toUpperCase()))];
    if (wanted.length === 0) return new Map();

    const stored = await this.quotes.find({ where: { ticker: In(wanted) } });
    const byTicker = new Map(stored.map((q) => [q.ticker, q]));

    const stale = wanted.filter((ticker) => {
      const quote = byTicker.get(ticker);
      return !quote || Date.now() - quote.fetchedAt.getTime() > QUOTE_TTL_MS;
    });

    if (stale.length > 0) {
      await this.refresh(stale, byTicker);
    }

    const result = new Map<string, Quote>();
    for (const ticker of wanted) {
      const quote = byTicker.get(ticker);
      if (!quote) continue;
      result.set(ticker, {
        ticker: quote.ticker,
        price: quote.price,
        quotedAt: quote.quotedAt,
        source: quote.source,
      });
    }
    return result;
  }

  /**
   * Busca e grava o que der. Um ticker que falha NÃO derruba os outros:
   * cada um é uma consulta independente, e uma carteira não pode perder o
   * preço inteiro porque um papel foi deslistado.
   *
   * Falha de consulta mantém a cotação ANTERIOR no mapa, se houver: preço
   * de ontem, declarado como de ontem, é melhor que nenhum preço — e é
   * melhor que um preço inventado. Quem não tinha nada continua sem nada.
   */
  private async refresh(
    tickers: string[],
    byTicker: Map<string, AssetQuote>,
  ): Promise<void> {
    const fetched = await Promise.all(
      tickers.map(async (ticker) => {
        try {
          return await this.provider.fetchQuote(ticker);
        } catch {
          // Já logado no cliente. Aqui o silêncio é a decisão: a falha de
          // um ticker é informação para a tela (linha a custo), não um
          // erro do pedido inteiro.
          return null;
        }
      }),
    );

    const now = new Date();
    for (const quote of fetched) {
      if (!quote) continue;

      const existing = byTicker.get(quote.ticker);
      const row =
        existing ??
        this.quotes.create({
          ticker: quote.ticker,
        });
      row.price = quote.price;
      row.currency = quote.currency;
      row.quotedAt = quote.quotedAt;
      row.fetchedAt = now;
      row.source = QUOTE_SOURCE;

      byTicker.set(quote.ticker, row);
    }

    const toPersist = fetched
      .filter((q): q is NonNullable<typeof q> => q !== null)
      .map((q) => byTicker.get(q.ticker)!);

    if (toPersist.length > 0) {
      // `upsert` pela mesma razão do `syncAssessments`: duas leituras
      // simultâneas (dashboard e portfólio, por exemplo) tentariam inserir
      // o mesmo ticker, e o par ler-depois-gravar não é atômico. Com
      // `ON CONFLICT`, quem decide é o banco, dentro da instrução.
      await this.quotes.upsert(
        toPersist.map((row) => ({
          ticker: row.ticker,
          price: row.price,
          currency: row.currency,
          quotedAt: row.quotedAt,
          fetchedAt: row.fetchedAt,
          source: row.source,
        })),
        ['ticker'],
      );
    }
  }
}
