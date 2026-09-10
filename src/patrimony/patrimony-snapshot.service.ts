import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  LessThan,
  MoreThan,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import Decimal from 'decimal.js';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  PatrimonyBasis,
  SnapshotPriceSource,
  PatrimonySnapshot,
  SnapshotValuation,
} from './entities/patrimony-snapshot.entity';
import { PatrimonyService } from './patrimony.service';
import {
  DatedFlow,
  MIN_EXPOSURE_RATIO,
  dietzDenominator,
  exposureRatio,
} from './utils/dietz.util';
import {
  factorToPercent,
  fixedIncomeDominates,
  fixedIncomeShare,
  percentOfIndex,
} from './utils/benchmark.util';
import { CdiSeriesService } from '../market-data/cdi-series.service';
import { compoundFactor } from '../market-data/utils/compound-factor.util';
import { weekendOnlyGap } from '../market-data/utils/date-window.util';
import {
  MesBr,
  concordar,
  contar,
  dataBr,
  decimalBr,
  dinheiroBr,
  mesBr,
} from '../common/text/pt-br';
import { conflict, semCampo } from '../common/http/conflict';
import {
  PriceHistory,
  PriceHistoryGap,
} from '../market-data/price-history.service';
import {
  GainBenchmark,
  LatestMarketGain,
  BackfillResult,
  CaptureSnapshotDto,
  CaptureSnapshotResult,
  FindSnapshotsQueryDto,
  PatrimonySnapshotPoint,
  RemoveSnapshotResult,
  SnapshotMonthlyGain,
  SnapshotClassValue,
  SnapshotComposition,
} from './dto/snapshot.dto';
import {
  firstDayOf,
  isClosedMonth,
  previousMonthTo,
  lastDayOf,
  monthsBetween,
  previousMonthOf,
} from './utils/month.util';

/**
 * O rótulo de cada base, que viaja no payload.
 *
 * Snapshot a custo NÃO responde "quanto meu patrimônio rendeu" — responde
 * "quanto eu aportei ao longo do tempo". As duas perguntas são úteis e
 * não são a mesma, e um gráfico rotulado errado responde a segunda
 * achando que respondeu a primeira.
 */
export const BASIS_LABELS: Record<
  PatrimonyBasis,
  { answers: string; doesNotAnswer: string }
> = {
  [PatrimonyBasis.COST]: {
    answers: 'Quanto eu aportei ao longo do tempo',
    doesNotAnswer:
      'Quanto meu patrimônio rendeu — para isso é preciso o preço de ' +
      'mercado de cada fechamento, que é a outra série',
  },
  [PatrimonyBasis.MARKET]: {
    answers:
      'Quanto meu patrimônio valia no fechamento do mês — ações a preço de ' +
      'mercado, renda fixa a modelo',
    doesNotAnswer:
      'Quanto eu aportei — para isso, a série a custo. A série a mercado é ' +
      'reconstruída do fechamento de cada mês, então ela depende do ' +
      'provedor de preço ter o histórico daquele papel',
  },
};

/**
 * O nome da base EM PORTUGUÊS, para frase.
 *
 * `PatrimonyBasis.MARKET` é o valor do contrato — ele viaja no campo
 * `basis`, onde é exato e útil. Interpolado numa frase vira nome de enum
 * dentro de texto: "Não há snapshot MARKET de 2026-07".
 */
function basisLabel(basis: PatrimonyBasis): string {
  return basis === PatrimonyBasis.MARKET ? 'a mercado' : 'a custo';
}

const ALL_CLASSES = [
  AssetClass.ACAO,
  AssetClass.BDR,
  AssetClass.CRIPTO,
  AssetClass.RENDA_FIXA,
];

/** Quantos proventos o mês teve e quanto somam — ver `proventoClause`. */
type ProventoTally = { count: number; total: Decimal };

/**
 * O rendimento do índice num mês, ou a razão de ele não ter saído.
 *
 * Mapa montado UMA vez por leitura e consultado por mês — ver
 * `cdiReturnsByMonth`. `percent` e `refusedBecause` são excludentes.
 */
interface MonthlyIndexReturn {
  percent: Decimal | null;
  refusedBecause: string | null;
}

type IndexReturns = Map<string, MonthlyIndexReturn>;

const SEM_PROVENTO: ProventoTally = { count: 0, total: new Decimal(0) };

/** `F` do mês: a soma dos fluxos datados, nunca uma segunda agregação. */
function somaDe(flows: DatedFlow[]): Decimal {
  return flows.reduce((total, flow) => total.plus(flow.amount), new Decimal(0));
}

@Injectable()
export class PatrimonySnapshotService {
  constructor(
    @InjectRepository(PatrimonySnapshot)
    private readonly snapshots: Repository<PatrimonySnapshot>,
    private readonly patrimony: PatrimonyService,
    private readonly cdiSeries: CdiSeriesService,
  ) {}

  /**
   * Grava (ou regrava) o snapshot de um mês fechado.
   *
   * IDEMPOTENTE, e o comportamento da segunda gravação depende da
   * NATUREZA do dado:
   *
   * - **COST recalcula.** É derivado do ledger, e o ledger do passado
   *   muda (import retroativo, evento corporativo lançado depois). Se o
   *   snapshot ficasse congelado, ele passaria a discordar do que o
   *   próprio sistema diz sobre aquele mês — e ninguém saberia qual dos
   *   dois está certo. Quando o valor muda, a resposta DIZ que mudou e
   *   qual era o anterior.
   * - **MARKET será imutável** quando existir: preço de mercado de uma
   *   data passada não é reproduzível, então a primeira gravação vence.
   *   Recalcular ali seria inventar um número novo com cara de histórico.
   */
  async capture(
    userId: number,
    dto: CaptureSnapshotDto,
    now = new Date(),
  ): Promise<CaptureSnapshotResult> {
    const basis = dto.basis ?? PatrimonyBasis.COST;

    const month = dto.month ? firstDayOf(dto.month) : previousMonthOf(now);
    if (!isClosedMonth(month, now)) {
      throw new BadRequestException(
        `${MesBr(month)} ainda não fechou. Um ponto de mês em aberto ` +
          'mudaria a cada operação nova, e a série existe justamente para ' +
          'ter pontos estáveis. Espere o mês virar.',
      );
    }

    const history = await this.loadHistoryForMarket(userId, basis, now);
    return this.captureMonth(userId, month, basis, now, history);
  }

  /**
   * Baixa o histórico de preço e RECUSA antes de escrever qualquer linha,
   * se o ledger estiver defasado de um evento corporativo.
   *
   * ---
   * A RECUSA DERRUBA A SÉRIE INTEIRA, NÃO O TICKER
   *
   * Não é rigor, é aritmética: cada ponto da série é a SOMA de todos os
   * papéis, então um ticker defasado corrompe TODOS os pontos, não só a
   * linha dele. Recusar apenas o papel produziria uma série completa e
   * errada — pior que série ausente, porque desenha normalmente e ninguém
   * tem como desconfiar do número.
   *
   * A mensagem NOMEIA ticker, data e razão de cada evento faltando: sem
   * isso a recusa não teria saída, porque o usuário não tem como descobrir
   * sozinho qual desdobramento de qual papel está faltando. Mesmo cuidado
   * da recusa de edição de operação, que nomeia a venda sem lastro.
   *
   * Grupamento entra aqui, ao contrário da suspeita por razão de preço: lá
   * a existência do evento é INFERIDA (e um papel que dobrou dá o mesmo
   * número), aqui o provedor DECLARA o evento.
   */
  private async loadHistoryForMarket(
    userId: number,
    basis: PatrimonyBasis,
    now: Date,
  ): Promise<PriceHistory | undefined> {
    if (basis !== PatrimonyBasis.MARKET) return undefined;

    const { history, unregisteredSplits } =
      await this.patrimony.loadMarketHistory(userId, now);

    if (unregisteredSplits.length > 0) {
      const lista = unregisteredSplits
        .map((s) => `${s.ticker} em ${dataBr(s.date)} (${s.ratio})`)
        .join('; ');
      const quantos = contar(
        unregisteredSplits.length,
        'evento corporativo',
        'eventos corporativos',
      );
      throw conflict(
        `A série a mercado não foi gravada: ${quantos} que a bolsa ` +
          `registrou ${concordar(unregisteredSplits.length, 'não está lançado', 'não estão lançados')} ` +
          `na sua carteira — ${lista}. Cada ponto da série é a ` +
          'soma de todos os papéis, então um papel defasado erraria TODOS ' +
          'os pontos, e não só a linha dele. Lance os eventos e reconstrua ' +
          'a série depois.',
        semCampo('evento-corporativo-faltando'),
      );
    }

    return history;
  }

  /**
   * Gera os snapshots de TODOS os meses fechados desde a primeira
   * movimentação.
   *
   * Existe porque a série a custo é RECONSTRUÍVEL: o ledger tem todas as
   * datas, e o patrimônio a custo numa data passada é função dele. Duas
   * consequências práticas — dá para ter a série inteira de um histórico
   * importado hoje, e o disparo mensal NÃO precisa ser confiável: se
   * falhar por três meses, isto recompõe.
   *
   * O que NÃO é reconstruível é `MARKET`, e é exatamente por isso que a
   * distinção precisa existir desde a primeira linha.
   */
  async backfill(
    userId: number,
    basis: PatrimonyBasis = PatrimonyBasis.COST,
    now = new Date(),
  ): Promise<BackfillResult> {
    // Uma vez para a série inteira: o histórico dos papéis não muda de mês
    // para mês, e baixá-lo por mês seria uma consulta por (papel × mês)
    // contra um provedor não oficial.
    const history = await this.loadHistoryForMarket(userId, basis, now);

    const first = await this.patrimony.getFirstMovementDate(userId);
    const lastClosed = previousMonthOf(now);

    if (!first || firstDayOf(first) > lastClosed) {
      return {
        monthsCaptured: 0,
        monthsRecalculated: 0,
        from: null,
        to: null,
        snapshots: [],
      };
    }

    const months = monthsBetween(first, lastClosed);
    const results: CaptureSnapshotResult[] = [];
    for (const month of months) {
      results.push(await this.captureMonth(userId, month, basis, now, history));
    }

    // Deduplicado por (papel, razão): um papel deslistado aparece em TODOS
    // os meses, e repetir a mesma lacuna cinquenta vezes esconderia as
    // outras em vez de informar.
    const gaps = new Map<string, PriceHistoryGap>();
    for (const result of results) {
      for (const gap of result.historyGaps ?? []) {
        gaps.set(`${gap.ticker}|${gap.reason}`, gap);
      }
    }

    return {
      monthsCaptured: results.length,
      monthsRecalculated: results.filter((r) => r.recalculated).length,
      ...(gaps.size > 0 ? { historyGaps: [...gaps.values()] } : {}),
      from: months[0],
      to: months[months.length - 1],
      snapshots: results.map((r) => r.snapshot),
    };
  }

  async findSeries(
    userId: number,
    query: FindSnapshotsQueryDto,
  ): Promise<PatrimonySnapshotPoint[]> {
    const basis = query.basis ?? PatrimonyBasis.COST;
    const where = {
      userId,
      basis,
      ...(query.from || query.to
        ? {
            referenceMonth: Between(
              query.from ? firstDayOf(query.from) : '0001-01-01',
              query.to ? firstDayOf(query.to) : '9999-12-01',
            ),
          }
        : {}),
    };

    const rows = await this.snapshots.find({
      where,
      order: { referenceMonth: 'ASC', assetClass: 'ASC' },
    });

    const byMonth = new Map<string, PatrimonySnapshot[]>();
    for (const row of rows) {
      const month = this.toIsoDate(row.referenceMonth);
      byMonth.set(month, [...(byMonth.get(month) ?? []), row]);
    }

    const points = [...byMonth.entries()].map(([month, monthRows]) =>
      this.toPoint(month, basis, monthRows),
    );

    if (basis === PatrimonyBasis.MARKET && points.length > 0) {
      await this.attachMonthlyGains(userId, points, query.from);
    }

    return points;
  }

  /**
   * `G = V_fim − V_início − F` em cada ponto a mercado.
   *
   * ---
   * O PONTO ANTERIOR É BUSCADO FORA DO RECORTE
   *
   * Filtrar de julho a dezembro não pode fazer julho perder o ganho: o mês
   * anterior existe no banco, só não foi pedido. Sem esta busca, o primeiro
   * ponto de toda consulta sairia sem ganho por um motivo que é da CONSULTA
   * e não do dado — e quem olhasse um ano de cada vez veria doze buracos por
   * ano, sempre em janeiro.
   *
   * ---
   * SÓ MÊS ADJACENTE
   *
   * Se agosto falta e a série pula de julho para setembro, a diferença
   * cobre dois meses. O fluxo até cobriria (a consulta é por intervalo),
   * mas o número deixaria de ser o que o campo promete — ganho DO mês. A
   * recusa diz que o mês anterior falta e que reconstruir a série resolve.
   */
  /**
   * O RENDIMENTO DO CDI DE CADA MÊS, com UMA ida à série para a faixa toda.
   *
   * ⚠️ **Uma janela por mês seriam 69 idas numa série de seis anos.** É a
   * mesma razão pela qual `getDatedFlowsByMonth` faz uma consulta para a
   * série inteira em vez de uma por ponto — está escrito lá, e vale igual
   * aqui: o Neon no free tier transforma isso na diferença entre a tela abrir
   * e a tela demorar.
   *
   * ⚠️ **FATIAR A JANELA NÃO MUDA O RESULTADO, e isso é garantido por
   * teste** — `compoundFactor` tem a propriedade
   * `fator([a,c)) === fator([a,b)) × fator([b,c))`, com o teste de
   * associatividade em `compound-factor.util.spec.ts`. Ela nasceu para o
   * resgate de renda fixa (um CDB de dois anos tem que bater com a soma dos
   * seus vinte e quatro meses), e **agora é garantia DESTE consumidor
   * também**: é ela que permite pedir a faixa inteira e cortar por mês em
   * memória, em vez de pedir mês a mês. Quem for afrouxá-la achando que é só
   * do resgate quebra esta leitura junto — e quebra em silêncio, porque o
   * número continua saindo.
   *
   * ---
   * O 503 VIRA RECUSA, NÃO PROPAGA
   *
   * ⚠️ `CdiSeriesService.window()` **lança `ServiceUnavailableException`**
   * quando não há série nenhuma para o período. Isso é o certo no resgate,
   * onde a resposta INTEIRA depende do CDI. Aqui seria a série de patrimônio
   * e o dashboard caindo por causa de UM campo, num dia em que o Banco
   * Central não respondeu — e o ganho, a rentabilidade e o total continuam
   * perfeitamente válidos. Capturado, vira recusa em todos os meses.
   */
  private async cdiReturnsByMonth(months: string[]): Promise<IndexReturns> {
    const returns: IndexReturns = new Map();
    if (months.length === 0) return returns;

    const from = firstDayOf(months[0]);
    const through = lastDayOf(months[months.length - 1]);

    let window: Awaited<ReturnType<CdiSeriesService['window']>>;
    try {
      window = await this.cdiSeries.window(from, through);
    } catch {
      // A frase é NOSSA, e não a do 503: a daquele fala de rendimento
      // indexado não calculado, que é o assunto do resgate. Aqui o que não
      // saiu é a comparação.
      for (const month of months) {
        returns.set(month, {
          percent: null,
          refusedBecause:
            'A série do CDI não está disponível agora — o Banco Central não ' +
            'respondeu e não há histórico gravado para o período. A ' +
            'comparação não foi feita; ela não é zero, é desconhecida. A ' +
            'rentabilidade em porcentagem, acima, continua valendo.',
        });
      }
      return returns;
    }

    const porMes = new Map<string, typeof window.rates>();
    for (const rate of window.rates) {
      const mes = `${rate.referenceDate.slice(0, 7)}-01`;
      porMes.set(mes, [...(porMes.get(mes) ?? []), rate]);
    }

    for (const month of months) {
      const fimDoMes = lastDayOf(month);
      const coberto = window.coverage.coveredThrough;

      // ⚠️ A cobertura é conferida POR MÊS, não pela janela: a janela pode
      // estar incompleta só na PONTA (o mês corrente, cuja taxa de hoje nunca
      // está publicada) e todos os meses fechados antes dela estarem
      // inteiros. Reprovar todos por causa do último apagaria a série toda.
      if (coberto === null || !weekendOnlyGap(coberto, fimDoMes)) {
        returns.set(month, {
          percent: null,
          refusedBecause:
            `A série do CDI ainda não cobre ${mesBr(month)} inteiro` +
            (coberto ? ` — ela está publicada até ${dataBr(coberto)}` : '') +
            '. Meio mês de CDI contra um mês inteiro de carteira daria uma ' +
            'comparação inflada, então ela não foi feita. A rentabilidade em ' +
            'porcentagem, acima, continua valendo.',
        });
        continue;
      }

      const doMes = porMes.get(month) ?? [];
      returns.set(month, {
        percent: factorToPercent(
          compoundFactor(doMes, new Decimal(100)),
        ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        refusedBecause: null,
      });
    }

    return returns;
  }

  private async attachMonthlyGains(
    userId: number,
    points: PatrimonySnapshotPoint[],
    from?: string,
  ): Promise<void> {
    const first = points[0].referenceMonth;
    const previous = from ? await this.pointBefore(userId, first) : null;
    const ordered = previous ? [previous, ...points] : points;

    // Os fluxos DATADOS servem os dois: `F` é a soma deles (a mesma fonte,
    // ver o aviso em `getDatedFlowsByMonth`) e o denominador da
    // rentabilidade precisa do dia de cada um.
    const [dated, proventos, indexReturns] = await Promise.all([
      this.patrimony.getDatedFlowsByMonth(
        userId,
        ordered[0].referenceMonth,
        ordered[ordered.length - 1].referenceMonth,
      ),
      this.patrimony.getProventoCountsByMonth(
        userId,
        ordered[0].referenceMonth,
        ordered[ordered.length - 1].referenceMonth,
      ),
      // UMA janela para a faixa toda, fatiada por mês em memória. Ver
      // `cdiReturnsByMonth` — e a associatividade do `compoundFactor`, que é
      // o que torna o fatiamento equivalente a pedir mês a mês.
      this.cdiReturnsByMonth(points.map((p) => p.referenceMonth)),
    ]);

    for (let i = 0; i < points.length; i += 1) {
      const point = points[i];
      const before = i === 0 ? previous : points[i - 1];
      const flows = dated.get(point.referenceMonth) ?? [];
      point.monthlyGain = this.gainBetween(
        before,
        point,
        somaDe(flows),
        proventos.get(point.referenceMonth) ?? SEM_PROVENTO,
        flows,
        indexReturns,
      );
    }
  }

  /**
   * O ganho do ÚLTIMO mês da série a mercado, para a tela Início.
   *
   * ⚠️ **Existe para não haver uma segunda fonte de verdade.** O front tem
   * como pedir a série inteira e pegar o último ponto — e aí a Início
   * passaria a depender de o consumidor reproduzir a regra de "qual é o
   * último", enquanto as quatro recusas continuam vivendo aqui. O número da
   * tela e o número do gráfico têm que sair do MESMO cálculo, e saem: este
   * método monta o ponto e chama o mesmo `gainBetween` que a série usa.
   *
   * Não reusa `findSeries` de propósito: aquele carrega a série inteira, e a
   * Início precisa de UM ponto. Numa carteira com anos de histórico seriam
   * dezenas de meses lidos e descartados a cada abertura da tela mais
   * visitada do app.
   *
   * `null` quando não existe série a mercado nenhuma — que é o estado de
   * quem ainda não reconstruiu o histórico, e não um erro.
   */
  async getLatestMarketGain(userId: number): Promise<LatestMarketGain | null> {
    const rows = await this.snapshots.find({
      where: { userId, basis: PatrimonyBasis.MARKET },
      order: { referenceMonth: 'DESC', assetClass: 'ASC' },
      take: 4,
    });
    if (rows.length === 0) return null;

    const referenceMonth = this.toIsoDate(rows[0].referenceMonth);
    const doMes = rows.filter(
      (row) => this.toIsoDate(row.referenceMonth) === referenceMonth,
    );
    const point = this.toPoint(referenceMonth, PatrimonyBasis.MARKET, doMes);

    const before = await this.pointBefore(userId, referenceMonth);
    const [dated, proventos, indexReturns] = await Promise.all([
      this.patrimony.getDatedFlowsByMonth(
        userId,
        referenceMonth,
        referenceMonth,
      ),
      this.patrimony.getProventoCountsByMonth(
        userId,
        referenceMonth,
        referenceMonth,
      ),
      this.cdiReturnsByMonth([referenceMonth]),
    ]);
    const flows = dated.get(referenceMonth) ?? [];

    return {
      referenceMonth,
      gain: this.gainBetween(
        before,
        point,
        somaDe(flows),
        proventos.get(referenceMonth) ?? SEM_PROVENTO,
        flows,
        indexReturns,
      ),
    };
  }

  /**
   * O ponto ANTERIOR mais recente, mesmo fora do recorte pedido.
   *
   * ⚠️ **Procura o último mês ANTES deste, e não o mês exatamente
   * anterior** — a diferença é o que torna a recusa honesta. Buscando só o
   * mês exato, `null` significava duas coisas incompatíveis: não existe
   * ponto nenhum antes deste (e aí "primeiro mês da série" é verdade), ou
   * existe com um buraco no meio (e aí é mentira). Com a série tendo maio e
   * pulando junho, um recorte a partir de julho respondia "este é o primeiro
   * mês da série a mercado" com maio no banco.
   *
   * Devolvendo o mais recente anterior, `null` volta a significar uma coisa
   * só, e a checagem de adjacência que já existia em `gainBetween` passa a
   * pegar o buraco e a NOMEAR o mês encontrado — que é o que diz à pessoa o
   * que reconstruir.
   */
  private async pointBefore(
    userId: number,
    month: string,
  ): Promise<PatrimonySnapshotPoint | null> {
    const rows = await this.snapshots.find({
      where: {
        userId,
        basis: PatrimonyBasis.MARKET,
        referenceMonth: LessThan(firstDayOf(month)),
      },
      order: { referenceMonth: 'DESC', assetClass: 'ASC' },
    });
    if (rows.length === 0) return null;

    // O `find` traz todos os meses anteriores; o ponto é montado só com as
    // linhas do mais recente deles.
    const referenceMonth = this.toIsoDate(rows[0].referenceMonth);
    const doMes = rows.filter(
      (row) => this.toIsoDate(row.referenceMonth) === referenceMonth,
    );
    return this.toPoint(referenceMonth, PatrimonyBasis.MARKET, doMes);
  }

  /**
   * A conta, e as recusas.
   *
   * A comparação de composição é COARSE de propósito, e o limite está
   * declarado: o ponto guarda quantas posições entraram a preço e quantas a
   * custo, não QUAIS. Uma troca — PETR4 sai do custo e VALE3 entra — mantém
   * os contadores e passa por aqui. O que esta checagem pega é a mudança de
   * BASE visível no ponto, que é o caso comum: a cotação chegou (ou faltou)
   * entre um mês e outro.
   */
  private gainBetween(
    before: PatrimonySnapshotPoint | null,
    point: PatrimonySnapshotPoint,
    netFlow: Decimal,
    proventos: ProventoTally,
    datedFlows: DatedFlow[] = [],
    indexReturns: IndexReturns = new Map(),
  ): SnapshotMonthlyGain {
    const gain = new SnapshotMonthlyGain();
    gain.previousMonth = before?.referenceMonth ?? null;
    gain.startValue = before?.total ?? null;
    gain.endValue = point.total;
    gain.netFlow = netFlow;
    gain.value = null;
    gain.refusedBecause = null;
    gain.percent = null;
    gain.percentRefusedBecause = null;
    gain.benchmark = null;
    gain.doesNotAnswer = this.gainDoesNotAnswer(point, proventos);

    if (!before) {
      gain.refusedBecause =
        'Este é o primeiro mês da série a mercado: não há ponto anterior ' +
        'para comparar, e ganho precisa de dois.';
      return gain;
    }

    if (before.referenceMonth !== previousMonthTo(point.referenceMonth)) {
      gain.refusedBecause =
        `O ponto anterior a este é de ${mesBr(before.referenceMonth)}, ` +
        'e não do mês imediatamente anterior. A diferença cobriria mais de ' +
        'um mês, e este número é o ganho DO mês. Reconstrua a série para ' +
        'preencher o que falta.';
      return gain;
    }

    const troca = this.baseChange(before, point);
    if (troca) {
      gain.refusedBecause = troca;
      return gain;
    }

    gain.value = point.total.minus(before.total).minus(netFlow);
    this.attachPercent(gain, before, point, datedFlows, indexReturns);
    return gain;
  }

  /**
   * A RENTABILIDADE, e a quinta recusa — que é PRÓPRIA da divisão.
   *
   * ---
   * AS QUATRO PRIMEIRAS SÃO HERDADAS, sem exceção
   *
   * Se `value` é nulo, a porcentagem é nula: ela é o mesmo `G` dividido, e
   * não existe caso em que a razão seja confiável e o numerador não seja.
   * Isso é garantido por CONSTRUÇÃO — este método só é chamado depois de
   * `gain.value` ter sido calculado, no fim do caminho feliz de
   * `gainBetween`. Uma recusa que passasse a devolver `value` sem passar por
   * aqui não ganharia porcentagem por acidente.
   *
   * ---
   * A QUINTA: o capital ficou exposto pouco tempo
   *
   * Medido em 09/09/2026, e é o que a torna necessária:
   *
   *     vendeu tudo no dia 5   → G 100 / denominador 1.666,67 = 6,00%
   *     vendeu tudo no dia 28  → G 100 / denominador 9.333,33 = 1,07%
   *
   * O mesmo ganho vira 6,00% ou 1,07% conforme o tempo de exposição. A
   * aritmética está certa nos dois; chamar o primeiro de "rentabilidade do
   * mês" é que não está. O critério e o limiar (PROVISÓRIO) estão em
   * `dietz.util.ts`.
   *
   * **`percent` nulo com `value` presente é um estado NOVO**, e é por isso
   * que a razão tem recusa própria em vez de zerar o ganho junto: o valor
   * absoluto continua verdadeiro num mês de exposição curta — foram R$ 100
   * mesmo. O que não dá para afirmar é a taxa.
   */
  private attachPercent(
    gain: SnapshotMonthlyGain,
    before: PatrimonySnapshotPoint,
    point: PatrimonySnapshotPoint,
    datedFlows: DatedFlow[],
    indexReturns: IndexReturns,
  ): void {
    const denominator = dietzDenominator(
      before.total,
      datedFlows,
      point.referenceMonth,
    );
    const exposure = exposureRatio(denominator, before.total, point.total);

    if (denominator.lessThanOrEqualTo(0) || exposure === null) {
      gain.percentRefusedBecause =
        'Não houve capital investido neste mês para a rentabilidade ser ' +
        'uma fração de alguma coisa. O ganho em reais continua valendo.';
      return;
    }

    if (exposure.lessThan(MIN_EXPOSURE_RATIO)) {
      // `decimalBr`, e não `toFixed(0)`: a varredura de texto de usuário
      // recusa `toFixed` em frase sem exceção, e ela está certa em não abrir
      // uma — "sem casa decimal desta vez" é o tipo de exceção que a próxima
      // frase herda sem pensar.
      const porcento = decimalBr(exposure.times(100), 0);
      gain.percentRefusedBecause =
        `O dinheiro ficou investido só cerca de ${porcento}% do ` +
        'mês, e uma taxa apurada sobre tão pouco tempo não é comparável com ' +
        'a de um mês inteiro — o mesmo ganho em reais viraria uma ' +
        'porcentagem muito maior. O ganho em reais continua valendo.';
      return;
    }

    gain.percent = gain
      .value!.dividedBy(denominator)
      .times(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    // ⚠️ ÚLTIMA LINHA DO CAMINHO FELIZ, e é isso que faz o `benchmark` sair
    // nulo em toda recusa acima sem ninguém nulá-lo à mão. Ver
    // `attachBenchmark`.
    this.attachBenchmark(gain, point, indexReturns);
  }

  /**
   * A COMPARAÇÃO CONTRA O CDI — a sexta recusa, e as duas que são dela.
   *
   * ---
   * AS CINCO PRIMEIRAS SÃO HERDADAS, e por CONSTRUÇÃO
   *
   * Este método só é chamado na última linha do caminho feliz de
   * `attachPercent`, que por sua vez só roda no caminho feliz de
   * `gainBetween`. Ganho recusado ou taxa recusada nem chegam aqui, e por
   * isso `benchmark` sai `null` inteiro nesses casos **sem ninguém precisar
   * lembrar de nulá-lo**.
   *
   * ⚠️ Isso é a regra que `percentRefusedBecause` já segue, valendo para o
   * TERCEIRO nível antes de ele existir. Sem ela, a célula da tela escreveria
   * a mesma explicação três vezes empilhadas — recusa do ganho, recusa da
   * taxa e recusa do benchmark, todas dizendo o mesmo. Quem quiser mover esta
   * chamada para fora do caminho feliz precisa reintroduzir a nulagem à mão,
   * e não vai lembrar.
   *
   * ---
   * AS DUAS PRÓPRIAS
   *
   * 1. **A série do CDI não cobre o mês inteiro.** Meio mês de CDI contra um
   *    mês inteiro de carteira INFLA o resultado — o denominador fica menor
   *    do que foi. Isto também é o que cobre o mês em ABERTO: um mês que
   *    ainda não terminou nunca tem CDI publicado até o fim, então cai aqui
   *    sem precisar de uma checagem de calendário própria.
   * 2. **A renda fixa domina o que está sendo comparado** — ver
   *    `benchmark.util.ts`, que é onde o critério e o limiar moram.
   *
   * E uma terceira que não é recusa de regra, é do mundo: `indexPercent` zero
   * ou negativo faz a divisão explodir a escala. Ver `percentOfIndex`.
   */
  private attachBenchmark(
    gain: SnapshotMonthlyGain,
    point: PatrimonySnapshotPoint,
    indexReturns: IndexReturns,
  ): void {
    const rendaFixa =
      point.byClass.find((linha) => linha.assetClass === AssetClass.RENDA_FIXA)
        ?.value ?? new Decimal(0);
    const share = fixedIncomeShare(rendaFixa, point.total);

    const benchmark = new GainBenchmark();
    benchmark.index = 'CDI';
    benchmark.scopeLabel = 'a carteira inteira, renda fixa incluída';
    benchmark.indexPercent = null;
    benchmark.percentOfIndex = null;
    benchmark.refusedBecause = null;
    benchmark.doesNotAnswer = this.benchmarkDoesNotAnswer(
      rendaFixa,
      point.total,
    );
    gain.benchmark = benchmark;

    // ⚠️ A ORDEM DAS DUAS RECUSAS É DECISÃO, e tem teste próprio.
    //
    // Elas podem valer no MESMO mês — carteira majoritariamente em renda fixa
    // e série do CDI ainda curta. A da fatia vem primeiro porque é
    // ESTRUTURAL: ela fala do que a carteira É, não some sozinha, e nenhuma
    // espera resolve. A da cobertura é TRANSITÓRIA — o Banco Central publica
    // amanhã e o número aparece.
    //
    // Invertida, a tela diria "espere a série do CDI" a quem, publicada a
    // série, continuaria sem comparação nenhuma — mandando esperar por algo
    // que não vai mudar nada. Ordem sem teste é o que se reverte sem ninguém
    // notar, e o mutante que troca as duas derruba 1.
    if (fixedIncomeDominates(share)) {
      benchmark.refusedBecause =
        `R$ ${dinheiroBr(rendaFixa)} dos R$ ${dinheiroBr(point.total)} deste ` +
        'mês ' +
        'estão em renda fixa, que é a maior parte do que seria comparado. A ' +
        'parte indexada ao CDI reporta de volta a própria taxa contratada, ' +
        'então a comparação seria em boa medida da carteira consigo mesma — ' +
        'e o resultado pareceria um veredito sem ser um. A rentabilidade em ' +
        'porcentagem, acima, continua valendo.';
      return;
    }

    const doMes = indexReturns.get(point.referenceMonth);
    if (!doMes || doMes.refusedBecause !== null) {
      benchmark.refusedBecause =
        doMes?.refusedBecause ??
        'A série do CDI deste mês não foi consultada, então não há com o que ' +
          'comparar. A rentabilidade em porcentagem, acima, continua valendo.';
      return;
    }

    benchmark.indexPercent = doMes.percent;
    const razao = percentOfIndex(gain.percent!, doMes.percent!);
    if (razao === null) {
      benchmark.refusedBecause =
        `O CDI rendeu ${decimalBr(doMes.percent!, 2)}% neste mês, e uma ` +
        'comparação contra um rendimento tão perto de zero devolveria uma ' +
        'porcentagem enorme sem querer dizer nada. A rentabilidade em ' +
        'porcentagem, acima, continua valendo.';
      return;
    }

    benchmark.percentOfIndex = razao;
  }

  /**
   * O QUE A COMPARAÇÃO NÃO RESPONDE — e sai SEMPRE, inclusive com número.
   *
   * ⚠️ **O viés do provento é PIOR numa razão do que no valor absoluto, e é
   * ENVIESADO — não aleatório: o CDI não tem data-ex e a carteira tem.**
   * Provento não lançado sai da carteira sem ser contado, então o numerador
   * fica menor e o denominador não sofre nada. O erro anda todo para um lado
   * só, e uma carteira de dividendos reporta sistematicamente menos do CDI do
   * que rendeu.
   *
   * A fatia de renda fixa é nomeada em REAIS, sempre — não "parte do seu
   * patrimônio é renda fixa", que é ressalva vaga sobre a qual não dá para
   * decidir nada. A API tem o valor na mão.
   *
   * ⚠️ Diz **"renda fixa"**, nunca "renda fixa indexada ao CDI": o snapshot
   * guarda o total por classe e não separa indexado de prefixado. Afirmar a
   * segunda coisa seria dizer o que não se sabe — ver o limite declarado em
   * `benchmark.util.ts`.
   */
  private benchmarkDoesNotAnswer(rendaFixa: Decimal, total: Decimal): string {
    const provento =
      'E o CDI não tem data-ex: provento que você não lançou sai da carteira ' +
      'sem ser contado, então esta comparação puxa para baixo, sempre no ' +
      'mesmo sentido.';

    if (rendaFixa.lessThanOrEqualTo(0)) return provento;

    return (
      `R$ ${dinheiroBr(rendaFixa)} dos R$ ${dinheiroBr(total)} comparados ` +
      'estão em ' +
      'renda fixa, e a parte indexada ao CDI tende a reportar a própria taxa ' +
      `contratada. ${provento}`
    );
  }

  /**
   * A troca de base entre os dois pontos, se houver — em frase pronta.
   *
   * Cada uma destas diferenças significa que parte do número passou a ser
   * apurada de outro jeito, e a variação contém essa troca. Chamar isso de
   * ganho seria inventar rendimento no mês em que a cotação chegou.
   */
  private baseChange(
    before: PatrimonySnapshotPoint,
    point: PatrimonySnapshotPoint,
  ): string | null {
    const antes = before.composition;
    const agora = point.composition;

    if (antes.valuation !== agora.valuation) {
      return (
        `A composição mudou entre ${mesBr(before.referenceMonth)} e ` +
        `${mesBr(point.referenceMonth)}: o mês anterior foi apurado ` +
        `como ${antes.valuation} e este como ${agora.valuation}. A diferença ` +
        'entre os dois contém a troca de base, não só o que a carteira ' +
        'rendeu.'
      );
    }

    if (antes.positionsAtCost > 0 !== agora.positionsAtCost > 0) {
      return (
        `Em ${mesBr(before.referenceMonth)} havia ` +
        `${contar(antes.positionsAtCost, 'posição', 'posições')} sem cotação ` +
        `e neste mês há ${agora.positionsAtCost}. Uma posição que passa a ter preço muda ` +
        'de valor pela chegada da cotação, e isso apareceria como ' +
        'valorização que nunca aconteceu.'
      );
    }

    if (before.priceSource !== point.priceSource) {
      return (
        'Os dois meses não foram apurados do mesmo jeito: um veio do ' +
        'fechamento do próprio mês e o outro do preço do dia em que foi ' +
        'gravado. A diferença entre eles carrega essa distância, e não só o ' +
        'que a carteira rendeu. Grave o mês capturado de novo para ' +
        'reconstruí-lo.'
      );
    }

    return null;
  }

  /**
   * O que a conta NÃO vê, e sai em todo ponto — inclusive nos que têm ganho.
   *
   * ---
   * ⚠️ A FRASE DO PROVENTO MUDOU DE TEXTO EM VEZ DE SAIR (Bloco 4b)
   *
   * Antes do bloco, dividendo e JCP não eram registrados como saída da
   * carteira: na data-ex o preço caía, a posição não mudava, e o ganho
   * saía menor exatamente pelo valor do provento. O vazamento era
   * ESTRUTURAL, e a frase dizia isso.
   *
   * Agora o provento lançado entra em `netFlow`, e o vazamento passou a ser
   * CONDICIONAL AO LANÇAMENTO. Apagar a frase teria sido o erro: quem não
   * lança o provento continua com o ganho subestimado, do mesmo jeito e
   * pelo mesmo valor, e passaria a não ter nada na tela dizendo isso —
   * um vazamento declarado viraria um vazamento não declarado, que é pior
   * do que estava. No Brasil isso é quase toda carteira: sem a frase, a
   * carteira de dividendos pareceria a que menos rende, que é a conclusão
   * oposta à verdade.
   *
   * Então a frase passa a DIZER O ESTADO: quantos proventos entraram neste
   * mês, e que o que não foi lançado continua fora. Um mês sem provento
   * lançado recebe a frase inteira de antes — é indistinguível de um mês
   * sem provento nenhum, e é justamente isso que ela precisa admitir.
   *
   * O JCP some com os 15% retidos na fonte de qualquer jeito, porque
   * `totalAmount` é o líquido creditado — mesma família do IR e do IOF de
   * um resgate de renda fixa, e por isso a mesma frase.
   */
  private gainDoesNotAnswer(
    point: PatrimonySnapshotPoint,
    proventos: ProventoTally,
  ): string {
    const partes = [this.proventoClause(proventos)];

    if (point.composition.positionsAtCost > 0) {
      partes.push(
        `${contar(point.composition.positionsAtCost, 'posição', 'posições')} ` +
          `deste mês ${concordar(point.composition.positionsAtCost, 'entrou', 'entraram')} ` +
          'pelo custo nos dois pontos: essa parte não varia, e o ganho vale ' +
          'só para o resto',
      );
    }

    return `${partes.join('; ')}.`;
  }

  /**
   * A cláusula do provento, nos dois estados. Ela nunca some: o segundo
   * período vale igual nos dois, porque o app não tem como saber o que não
   * foi lançado.
   */
  private proventoClause(proventos: ProventoTally): string {
    if (proventos.count === 0) {
      return (
        'O ganho não inclui dividendos e JCP: nenhum foi registrado neste ' +
        'mês, e provento não registrado não é descontado da carteira — na ' +
        'data-ex o preço cai, a posição não muda e o ganho sai menor ' +
        'exatamente pelo valor dele. O mesmo vale para o IR e o IOF ' +
        'retidos num resgate de renda fixa'
      );
    }

    return (
      `O ganho já desconta ${contar(proventos.count, 'provento', 'proventos')} ` +
      `registrado${proventos.count > 1 ? 's' : ''} neste mês, somando ` +
      `R$ ${dinheiroBr(proventos.total)} — mas só o que foi registrado: ` +
      'dividendo ou JCP que você não lançou continua saindo da carteira ' +
      'sem ser contado, e faz o ganho parecer menor do que foi. No JCP, os ' +
      '15% retidos na fonte ficam de fora mesmo quando ele é lançado, ' +
      'porque o valor guardado é o líquido — como o IR e o IOF retidos num ' +
      'resgate de renda fixa'
    );
  }

  /**
   * Remove o ponto de um mês de uma série.
   *
   * ---
   * POR QUE ESTA ROTA PRECISA EXISTIR
   *
   * O 409 de `captureMonth` manda "apague a linha antes de capturar de
   * novo" desde que MARKET virou imutável — e não havia como apagar linha
   * nenhuma. Era instrução impossível: um ponto MARKET gravado errado (mês
   * capturado com preço de duas semanas depois, ledger que ainda não tinha
   * a operação retroativa) ficava permanente, e a série carregava o número
   * errado para sempre com o gráfico desenhando normalmente.
   *
   * A imutabilidade de MARKET é sobre REGRAVAR — pôr a foto de hoje no
   * lugar do histórico, em silêncio. Não é sobre ser impossível descartar
   * um ponto sabidamente errado. Um ponto errado é pior que ponto nenhum:
   * ponto nenhum aparece como série mais curta, que é honesto.
   *
   * ---
   * REMOVER DEIXOU DE SER PERDA DEFINITIVA — E A DIFERENÇA É DE QUEM SE
   * DEPENDE
   *
   * Enquanto MARKET só era capturável, apagar um ponto de mês antigo
   * levava embora um número que não voltava. Com o fechamento histórico,
   * as duas séries se reconstroem: COST a partir do ledger, que é banco
   * próprio; MARKET a partir do provedor, que é endpoint não oficial e
   * pode não ter mais aquele papel.
   *
   * A consequência continua saindo escrita no payload, e continua sendo
   * diferente para cada base — o que mudou não é "dá ou não dá", é DE QUEM
   * cada uma depende para voltar.
   */
  async remove(
    userId: number,
    month: string,
    basis: PatrimonyBasis = PatrimonyBasis.COST,
  ): Promise<RemoveSnapshotResult> {
    const referenceMonth = firstDayOf(month);

    const rows = await this.snapshots.find({
      where: { userId, referenceMonth, basis },
      order: { assetClass: 'ASC' },
    });

    // 404, e não 204 idempotente: quem apaga um ponto está corrigindo um
    // número errado que viu na tela, e "não havia nada aqui" quase sempre
    // significa mês ou base trocados. Responder "pronto, removido" sobre
    // um mês que nunca teve linha deixaria o ponto errado no lugar, com
    // quem pediu convencido de que já resolveu.
    if (rows.length === 0) {
      throw new NotFoundException(
        `Não há ponto de ${mesBr(referenceMonth)} na série ` +
          `${basisLabel(basis)} para remover. Confira o mês e a base da ` +
          'série que você quis apagar.',
      );
    }

    const removed = this.toPoint(referenceMonth, basis, rows);
    // As duas séries voltam. A diferença é de quem cada uma depende, e é
    // isso que a frase abaixo separa.
    const recapturable = true;

    // Escrita pela entity carregada, nunca `delete({ ... })` por critério.
    await this.snapshots.remove(rows);

    return {
      removed,
      rowsRemoved: rows.length,
      recapturable,
      consequence:
        basis === PatrimonyBasis.COST
          ? 'Este ponto é reconstruível: ele é função do ledger, e ' +
            'reconstruir a série de patrimônio o traz de volta com o valor ' +
            'que o ledger disser hoje.'
          : 'Este ponto é reconstruível a partir do fechamento daquele ' +
            'mês, e reconstruir a série o traz de volta. A ressalva é a ' +
            'fonte: o preço vem de um provedor externo, que pode não ter ' +
            'mais o histórico daquele papel (deslistagem, troca de ' +
            'ticker). Se isso acontecer, a posição volta pelo custo, e o ' +
            'valor removido nesta resposta é o único registro do número ' +
            'que havia.',
    };
  }

  private async captureMonth(
    userId: number,
    month: string,
    basis: PatrimonyBasis,
    now: Date,
    history?: PriceHistory,
  ): Promise<CaptureSnapshotResult> {
    const cutoff = lastDayOf(month);
    // A composição segue o BASIS. Usar a de custo para uma linha marcada
    // como MARKET gravaria um número que contradiz o próprio rótulo — e o
    // rótulo é a única coisa que separa as duas séries depois.
    const composition =
      basis === PatrimonyBasis.MARKET
        ? await this.patrimony.getMarketCompositionAt(userId, cutoff, history)
        : await this.patrimony.getCostCompositionAt(userId, cutoff);

    const existing = await this.snapshots.find({
      where: { userId, referenceMonth: month, basis },
    });

    // ---
    // RECONSTRUÍDO VENCE CAPTURADO, E NUNCA EM SILÊNCIO
    //
    // MARKET era imutável porque o único preço acessível era o de HOJE:
    // regravar trocava o histórico por uma foto de agora. Com o
    // fechamento histórico, regravar é o OPOSTO disso — aplica o preço da
    // própria data de corte, e o valor só muda quando havia motivo (o
    // ledger foi corrigido, um evento corporativo entrou, ou a linha
    // antiga era uma captura a preço de hoje).
    //
    // Então a assimetria muda de lugar: não é COST recalcula e MARKET
    // congela, é reconstrução regrava e captura não. Como nada mais
    // escreve CAPTURE, o que sobra é a regra de COST — regravar avisando,
    // com `recalculated` e `previousTotal`, no mesmo formato.
    const previousTotal = existing.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );

    // Toda linha MARKET nova nasce RECONSTRUÍDA: o preço vem do
    // fechamento do próprio corte. `CAPTURE` sobrevive só nas linhas
    // gravadas antes desta mudança — nada mais o escreve, e é isso que
    // torna "reconstruído vence capturado" uma regra sobre o passado, não
    // uma escolha a cada gravação.
    const priceSource =
      basis === PatrimonyBasis.MARKET
        ? SnapshotPriceSource.HISTORICAL_SERIES
        : null;

    const rows = ALL_CLASSES.map((assetClass) => {
      const entry = composition.byClass[assetClass];
      const found = existing.find((row) => row.assetClass === assetClass);
      if (found) {
        found.value = entry.value;
        found.valuation = entry.valuation;
        found.pricedPositions = entry.pricedPositions;
        found.positionsAtCost = entry.positionsAtCost;
        found.priceAsOf = composition.oldestPriceAsOf;
        found.priceSource = priceSource;
        found.capturedAt = now;
        return found;
      }
      return this.snapshots.create({
        userId,
        referenceMonth: month,
        basis,
        assetClass,
        value: entry.value,
        valuation: entry.valuation,
        pricedPositions: entry.pricedPositions,
        positionsAtCost: entry.positionsAtCost,
        priceAsOf: composition.oldestPriceAsOf,
        priceSource,
        capturedAt: now,
      });
    });

    const total = rows.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );
    const created = existing.length === 0;
    const recalculated = !created && !total.equals(previousTotal);

    // Escrita pela entity carregada, nunca por critério.
    const saved = await this.snapshots.save(rows);

    return {
      snapshot: this.toPoint(month, basis, saved),
      created,
      recalculated,
      // O papel que não pôde ser precificado NESTE mês sai na resposta com
      // a razão. Ele já está dentro do total, a custo, e sem esta lista o
      // ponto pareceria inteiramente a mercado.
      ...(composition.gaps.length > 0 ? { historyGaps: composition.gaps } : {}),
      ...(recalculated ? { previousTotal } : {}),
      ...(recalculated
        ? await this.staleMonthsWarning(userId, month, basis)
        : {}),
    };
  }

  /**
   * Uma operação retroativa entra na base de custo de TODOS os meses
   * seguintes, não só do mês dela. Regravar só o mês alvo conserta um
   * ponto e deixa os posteriores mentindo — divergência silenciosa entre
   * pontos da MESMA série, que é o pior lugar para ela estar, porque o
   * gráfico continua desenhando normalmente.
   *
   * Não regrava sozinho, de propósito: o backfill percorre todos os meses
   * e é decisão de quem chamou. Mas o aviso não é opcional.
   */
  /**
   * Aviso de série obsoleta para quem MEXEU NO LEDGER fora do snapshot —
   * hoje, a edição de operação (`PATCH /operations/:id`).
   *
   * A diferença para o `staleMonthsWarning` interno é o limite: lá o mês
   * alvo acabou de ser regravado, então só os POSTERIORES ficaram velhos
   * (`MoreThan`); aqui não se regravou nada, então o mês da operação
   * também está velho (`MoreThanOrEqual`). Um `MoreThan` copiado sem
   * pensar deixaria justamente o ponto mais óbvio de fora.
   *
   * Vale para as duas bases: quando o MARKET existir, uma operação
   * retroativa muda a quantidade em custódia e portanto o valor a mercado
   * daquele mês também.
   */
  async ledgerChangeWarning(
    userId: number,
    fromMonth: string,
  ): Promise<string | undefined> {
    const affected = await this.snapshots.find({
      where: { userId, referenceMonth: MoreThanOrEqual(fromMonth) },
    });
    const months = new Set(
      affected.map((row) => this.toIsoDate(row.referenceMonth)),
    );
    if (months.size === 0) return undefined;

    return (
      `A série de patrimônio tem ${contar(months.size, 'mês gravado', 'meses gravados')} ` +
      `em ${mesBr(fromMonth)} ou depois, e todos passaram a divergir do ` +
      'ledger: a operação editada entra na base de custo do mês dela e de ' +
      'todos os seguintes. Reconstrua a série de patrimônio para regravar ' +
      'todos os meses de uma vez.'
    );
  }

  private async staleMonthsWarning(
    userId: number,
    month: string,
    basis: PatrimonyBasis,
  ): Promise<{ staleMonthsWarning?: string }> {
    const later = await this.snapshots.find({
      where: { userId, basis, referenceMonth: MoreThan(month) },
    });
    const months = new Set(
      later.map((row) => this.toIsoDate(row.referenceMonth)),
    );
    if (months.size === 0) return {};

    // A frase NÃO afirma mais a causa. Em COST ela era sempre "o ledger
    // mudou"; com a reconstrução a mercado, o valor também muda quando o
    // ponto antigo era uma captura a preço de outro dia — e aí dizer "a
    // operação retroativa" seria diagnóstico errado com cara de certeza.
    return {
      staleMonthsWarning:
        `O valor de ${mesBr(month)} mudou, então ` +
        `${concordar(months.size, 'o mês seguinte que já foi gravado pode estar desatualizado', `os ${months.size} meses seguintes que já foram gravados podem estar desatualizados`)} ` +
        'pelo mesmo motivo — o que muda um mês costuma valer para os ' +
        'posteriores. Reconstrua a série de patrimônio para regravar ' +
        'todos os meses de uma vez.',
    };
  }

  private toPoint(
    month: string,
    basis: PatrimonyBasis,
    rows: PatrimonySnapshot[],
  ): PatrimonySnapshotPoint {
    const point = new PatrimonySnapshotPoint();
    point.referenceMonth = month;
    point.basis = basis;
    point.answers = BASIS_LABELS[basis].answers;
    point.cutoffDate = lastDayOf(month);
    point.total = rows.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );
    point.byClass = rows.map((row) => {
      const entry = new SnapshotClassValue();
      entry.assetClass = row.assetClass;
      entry.value = row.value;
      entry.valuation = row.valuation ?? SnapshotValuation.COST;
      entry.pricedPositions = row.pricedPositions ?? 0;
      entry.positionsAtCost = row.positionsAtCost ?? 0;
      return entry;
    });
    point.composition = this.compositionOf(rows);
    // A procedência do preço viaja com o ponto: um ponto reconstruído do
    // fechamento do mês e um capturado com o preço de outro dia são dois
    // números diferentes, e a tela não tem como saber qual está vendo.
    point.priceSource = rows[0]?.priceSource ?? null;
    // DERIVADO da linha, não constante: um ponto inteiramente cotado e um
    // com metade a custo diziam exatamente a mesma frase, e a segunda era
    // falsa por omissão.
    point.doesNotAnswer = this.doesNotAnswerFor(
      basis,
      point.composition,
      point.priceSource,
    );
    point.capturedAt = rows[0]?.capturedAt;
    return point;
  }

  /** A composição do ponto, somada das linhas por classe. */
  private compositionOf(rows: PatrimonySnapshot[]): SnapshotComposition {
    const composition = new SnapshotComposition();
    composition.pricedPositions = rows.reduce(
      (acc, row) => acc + (row.pricedPositions ?? 0),
      0,
    );
    composition.positionsAtCost = rows.reduce(
      (acc, row) => acc + (row.positionsAtCost ?? 0),
      0,
    );

    const dates = rows
      .map((row) => row.priceAsOf)
      .filter((date): date is string => Boolean(date))
      .map((date) => this.toIsoDate(date));
    composition.priceAsOf = dates.length === 0 ? null : dates.sort()[0];

    const labels = new Set(
      rows
        .filter((row) => !row.value.isZero())
        .map((row) => row.valuation ?? SnapshotValuation.COST),
    );
    // Classe zerada NÃO entra no rótulo do ponto: uma carteira só de ações
    // cotadas tem três linhas em zero marcadas COST, e deixá-las contar
    // faria todo ponto sair MISTA — o rótulo perderia o sentido justamente
    // no caso limpo.
    composition.valuation =
      labels.size === 0
        ? SnapshotValuation.COST
        : labels.size === 1
          ? [...labels][0]
          : SnapshotValuation.MISTA;

    return composition;
  }

  /**
   * A frase do que o ponto NÃO responde, montada do que de fato entrou
   * nele.
   *
   * Era constante de `BASIS_LABELS`, e a constante mentia por omissão: um
   * ponto MARKET com metade das posições a custo dizia a mesma coisa que
   * um inteiramente cotado. O rótulo viaja com o dado justamente para não
   * precisar ser inferido — e um rótulo que não muda quando o dado muda
   * não está viajando com nada.
   */
  private doesNotAnswerFor(
    basis: PatrimonyBasis,
    composition: SnapshotComposition,
    priceSource: SnapshotPriceSource | null,
  ): string {
    if (basis === PatrimonyBasis.COST) {
      return BASIS_LABELS[basis].doesNotAnswer;
    }

    const parts = [BASIS_LABELS[basis].doesNotAnswer];

    if (composition.positionsAtCost > 0) {
      parts.push(
        `${contar(composition.positionsAtCost, 'posição', 'posições')} sem ` +
          `cotação ${concordar(composition.positionsAtCost, 'entrou', 'entraram')} ` +
          'pelo CUSTO, então esta parte do total não é preço de mercado',
      );
    }
    // A RESSALVA DEPENDE DA PROCEDÊNCIA, e depois da reconstrução ela
    // passou a ser falsa no caso normal: num ponto reconstruído o preço É o
    // do fechamento (ou o do último pregão até ele), e dizer "pode não ser"
    // semearia dúvida sobre o número certo. Num ponto CAPTURADO a ressalva
    // continua valendo inteira — capturar julho em setembro usa o preço de
    // setembro.
    if (composition.priceAsOf) {
      parts.push(
        priceSource === SnapshotPriceSource.CAPTURE
          ? `o preço usado é de ${dataBr(composition.priceAsOf)}, que pode não ser o ` +
              'do fechamento do mês'
          : `o preço é o do último pregão até o fechamento, em ` +
              dataBr(composition.priceAsOf),
      );
    }

    return parts.join('; ') + '.';
  }

  /**
   * `MARKET` está no enum e na unique desde a primeira migration, mas
   * gravar uma série a mercado sem cotação seria inventar número. Recusa
   * explícita, com a razão — não silêncio, e não um COST disfarçado.
   */
  /**
   * `MARKET` só pode gravar o mês que ACABOU de fechar, e o backfill é
   * COST para sempre.
   *
   * A razão é a mesma que fez o campo `basis` nascer no Bloco 3e: preço de
   * mercado de uma data passada é IRREPRODUZÍVEL. O sistema conhece o
   * preço de HOJE; gravar com ele o mês de março de dois anos atrás seria
   * inventar histórico com cara de histórico — o pior tipo de dado.
   *
   * O custo assumido, e ele precisa estar dito em vez de escondido: **a
   * série MARKET começa vazia e por meses será mais pobre que a COST**,
   * que tem o ledger inteiro atrás dela. Um gráfico com uma linha longa e
   * outra curta não é defeito: é a diferença entre o que dá para
   * reconstruir e o que só dá para capturar.
   */

  /** A coluna é `date`; conforme o driver, volta string ou Date. */
  private toIsoDate(value: string | Date): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value);
  }
}
