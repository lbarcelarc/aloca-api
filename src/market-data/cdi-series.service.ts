import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { contar, dataBr } from '../common/text/pt-br';
import { Between, Repository } from 'typeorm';
import { IndexRate, MarketIndexType } from './entities/index-rate.entity';
import { IndexRateCoverage } from './entities/index-rate-coverage.entity';
import { BcbSgsClient, SGS_CDI_SERIES, SGS_CDI_SOURCE } from './bcb-sgs.client';
import { DailyRate, SeriesCoverage } from './market-data.types';
import { weekendOnlyGap } from './utils/date-window.util';

/**
 * Quanto tempo a PONTA da série é considerada fresca.
 *
 * A taxa de hoje nunca está publicada, então a cobertura vai sempre
 * terminar antes da data pedida. Sem um TTL, toda leitura de dashboard
 * bateria no Banco Central de novo para descobrir a mesma coisa. Com ele,
 * a consulta é no máximo de 3 em 3 horas — e a série é publicada uma vez
 * por dia, então nada se perde.
 *
 * O TTL só adia a DESCOBERTA de um dia novo; ele nunca faz o sistema
 * inventar taxa. Enquanto a ponta não chega, a cobertura sai declarada
 * como incompleta, que é o comportamento certo de qualquer forma.
 */
const TAIL_REFRESH_TTL_MS = 3 * 60 * 60 * 1000;

/** Linhas por INSERT no preenchimento. Uma década de CDI são ~2.500 linhas. */
const UPSERT_CHUNK = 500;

export interface CdiWindow {
  rates: DailyRate[];
  coverage: SeriesCoverage;
}

/**
 * A série do CDI, com PREENCHIMENTO PREGUIÇOSO: quem precisa de um
 * período pede, e o que faltar é buscado no Banco Central na hora e
 * gravado.
 *
 * Não há CRON, e a ausência é deliberada. CRON só seria necessário se o
 * dado fosse irreproduzível — é o caso do preço de mercado, não o do CDI.
 * A série pública não muda, então falha de captura não é perda: a próxima
 * leitura busca de novo. (Mesmo raciocínio do backfill do snapshot a
 * custo: o que é função de uma fonte estável se recompõe.)
 *
 * As duas regras que este serviço existe para garantir:
 *
 * 1. NUNCA EXTRAPOLAR. Dia sem taxa publicada não recebe a taxa do dia
 *    anterior repetida, nem a média, nem zero. O rendimento é apurado até
 *    onde a série chega e a resposta DIZ até onde foi.
 * 2. NUNCA VIRAR ZERO. Série inexistente é 503 com a razão, nunca um CDB
 *    que não rendeu. Zero é plausível na tela e é o pior desfecho
 *    possível.
 */
@Injectable()
export class CdiSeriesService {
  private readonly logger = new Logger(CdiSeriesService.name);

  constructor(
    @InjectRepository(IndexRate)
    private readonly rates: Repository<IndexRate>,
    @InjectRepository(IndexRateCoverage)
    private readonly coverage: Repository<IndexRateCoverage>,
    private readonly client: BcbSgsClient,
  ) {}

  /**
   * Os dias úteis com taxa no intervalo SEMIABERTO `[from, through]`, em
   * que `through` já é a véspera do resgate — ver `SeriesCoverage.through`.
   *
   * Devolve também a cobertura, que é o que a resposta HTTP carrega. Um
   * intervalo sem nenhum dia útil (aplicou sexta, resgatou segunda)
   * devolve lista vazia com cobertura COMPLETA: não é falta de dado, é
   * ausência de pregão, e as duas coisas não podem sair iguais.
   */
  async window(from: string, through: string): Promise<CdiWindow> {
    if (from > through) {
      // Resgate no dia seguinte ao da aplicação: nenhum dia acresce.
      const coveredThrough = await this.currentCoverage();
      return {
        rates: [],
        coverage: buildCoverage(from, through, coveredThrough, 0),
      };
    }

    const coveredThrough = await this.ensureWindow(from, through);

    if (coveredThrough === null) {
      throw new ServiceUnavailableException(
        'A série do CDI não está disponível: o Banco Central não respondeu e ' +
          'não há histórico gravado para o período. O rendimento indexado não ' +
          'foi calculado — não é zero, é desconhecido. Tente de novo em alguns ' +
          'minutos.',
      );
    }

    const rows = await this.rates.find({
      where: {
        indexType: MarketIndexType.CDI,
        referenceDate: Between(from, minDate(through, coveredThrough)),
      },
      order: { referenceDate: 'ASC' },
    });

    const rates = rows.map((row) => ({
      referenceDate: row.referenceDate,
      dailyRate: row.dailyRate,
    }));

    return {
      rates,
      coverage: buildCoverage(from, through, coveredThrough, rates.length),
    };
  }

  private async currentCoverage(): Promise<string | null> {
    const row = await this.coverage.findOne({
      where: { indexType: MarketIndexType.CDI },
    });
    return row?.coveredThrough ?? null;
  }

  /**
   * Garante que a janela local cubra `[from, through]` e devolve o último
   * dia publicado — ou null se não há absolutamente nada.
   *
   * A janela local é sempre CONTÍGUA: a busca cobre a UNIÃO do que já
   * havia com o que foi pedido, nunca um pedaço solto no meio. Buscar só o
   * pedaço faltante deixaria um vão que, mais tarde, o produtório
   * atravessaria contando menos dias úteis do que existiram.
   */
  private async ensureWindow(
    from: string,
    through: string,
  ): Promise<string | null> {
    const existing = await this.coverage.findOne({
      where: { indexType: MarketIndexType.CDI },
    });

    const needsPast = !existing || from < existing.coveredFrom;
    const needsTail =
      !existing ||
      (!weekendOnlyGap(existing.coveredThrough, through) &&
        Date.now() - existing.fetchedAt.getTime() > TAIL_REFRESH_TTL_MS);

    if (!needsPast && !needsTail) {
      return existing.coveredThrough;
    }

    const fetchFrom = existing ? minDate(from, existing.coveredFrom) : from;
    const fetchThrough = existing
      ? maxDate(through, existing.coveredThrough)
      : through;

    let fetched: DailyRate[];
    try {
      fetched = await this.client.fetchDailySeries(
        SGS_CDI_SERIES,
        fetchFrom,
        fetchThrough,
      );
    } catch (error) {
      // Fonte fora do ar NÃO derruba o que já está gravado: segue com a
      // cobertura local, que a resposta declara. Só quando não há nada
      // local é que isso vira 503, lá em cima.
      this.logger.warn(
        `CDI indisponível no Banco Central, seguindo com a cobertura local: ${(error as Error).message}`,
      );
      return existing?.coveredThrough ?? null;
    }

    await this.persist(fetched);

    const lastPublished = fetched.reduce<string | null>(
      (acc, rate) =>
        acc === null || rate.referenceDate > acc ? rate.referenceDate : acc,
      null,
    );

    const coveredThrough = existing
      ? maxDate(
          existing.coveredThrough,
          lastPublished ?? existing.coveredThrough,
        )
      : lastPublished;

    if (coveredThrough === null) {
      // Pedimos e o Banco Central não tem nada no período (janela inteira
      // no futuro, por exemplo). Não há janela a registrar.
      return null;
    }

    // `upsert`, e NUNCA `save(create(...))` — a mesma razão do
    // `syncAssessments` do fiscal, e a mesma forma de defeito.
    //
    // O `findOne` lá em cima e a gravação aqui embaixo não são atômicos.
    // Duas leituras simultâneas com a tabela FRIA (dashboard e renda fixa
    // ao mesmo tempo, num banco recém-criado) não acham a linha, ambas
    // decidem inserir, e a segunda bate na PK: o Postgres recusa com
    // `23505` e o `UniqueViolationFilter` global traduz para 409 — numa
    // rota de LEITURA. Com `ON CONFLICT`, a decisão de inserir ou
    // atualizar é do BANCO, dentro da mesma instrução, e não há janela.
    //
    // Só aparece com a tabela fria, que é o estado de todo banco novo e de
    // nenhum ambiente já usado — foi assim que o `GET /tax/report/annual`
    // respondia 409 na primeira chamada.
    //
    // RESSALVA de concorrência que fica, e ela é segura por direção: dois
    // processos que buscaram janelas diferentes gravam cada um a SUA
    // união, então o último a escrever pode registrar uma janela mais
    // ESTREITA do que o total de linhas já presentes em `index_rates`. O
    // efeito é uma busca a mais na próxima leitura, que reconstrói a
    // janela — nunca uma janela mais LARGA do que o que foi baixado, que
    // seria declarar cobertura inexistente. Estreitar se conserta sozinho;
    // alargar mentiria no `SeriesCoverage`.
    await this.coverage.upsert(
      {
        indexType: MarketIndexType.CDI,
        coveredFrom: existing
          ? minDate(fetchFrom, existing.coveredFrom)
          : fetchFrom,
        coveredThrough,
        fetchedAt: new Date(),
      },
      ['indexType'],
    );

    return coveredThrough;
  }

  /**
   * `upsert` em lote, e não `save(entity)` linha a linha.
   *
   * A convenção da casa ("escrita pela entity carregada") existe para que
   * UPDATE e DELETE passem pela validação e pelos hooks de entidade; ela
   * fala de escrita por CRITÉRIO, que é outra coisa. Aqui é INSERT de
   * cache reconstruível, sem hook nenhum, e uma década de série são
   * milhares de linhas — gravar uma a uma seria milhares de round-trips
   * contra o Neon.
   */
  private async persist(rates: DailyRate[]): Promise<void> {
    const fetchedAt = new Date();

    for (let i = 0; i < rates.length; i += UPSERT_CHUNK) {
      const chunk = rates.slice(i, i + UPSERT_CHUNK).map((rate) => ({
        indexType: MarketIndexType.CDI,
        referenceDate: rate.referenceDate,
        dailyRate: rate.dailyRate,
        source: SGS_CDI_SOURCE,
        fetchedAt,
      }));

      await this.rates.upsert(chunk, ['indexType', 'referenceDate']);
    }
  }
}

export function buildCoverage(
  from: string,
  through: string,
  coveredThrough: string | null,
  businessDays: number,
): SeriesCoverage {
  const complete =
    coveredThrough !== null && weekendOnlyGap(coveredThrough, through);

  return {
    indexType: MarketIndexType.CDI,
    from,
    through,
    coveredThrough,
    complete,
    businessDays,
    source: SGS_CDI_SOURCE,
    note: complete
      ? `Rendimento apurado sobre ${contar(businessDays, 'dia útil', 'dias úteis')} ` +
        `de CDI, com a série completa até ${dataBr(through)}.`
      : // `coveredThrough` é nulo quando NENHUM dia do período foi
        // publicado. Interpolado direto, isso imprimia a palavra "null" na
        // tela — o mesmo defeito de formato, num caso mais raro.
        (coveredThrough
          ? `A série do CDI está publicada até ${dataBr(coveredThrough)}, e o `
          : 'A série do CDI ainda não tem nenhum dia publicado no período, e o ') +
        `período pedido vai até ${dataBr(through)}. O rendimento foi apurado ` +
        `só até onde a série alcança: os dias seguintes NÃO foram estimados ` +
        `nem zerados. O valor tende a subir quando as taxas restantes forem ` +
        `publicadas.`,
  };
}

function minDate(a: string, b: string): string {
  return a < b ? a : b;
}

function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}
