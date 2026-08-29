import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  FixedIncomeApplication,
  FixedIncomeRateMode,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';
import {
  calculateRedemption,
  RedemptionYield,
} from '../fixed-income/utils/redemption-calculator.util';
import { CdiSeriesService } from '../market-data/cdi-series.service';
import { QuoteService } from '../market-data/quote.service';
import { compoundFactor } from '../market-data/utils/compound-factor.util';
import { addDays } from '../market-data/utils/date-window.util';
import { PortfolioService } from '../portfolio/portfolio.service';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { calculatePosition } from '../operations/utils/position-calculator.util';
import {
  PatrimonyBasis,
  SnapshotValuation,
} from './entities/patrimony-snapshot.entity';
import { PositionValuation } from '../portfolio/portfolio.service';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../common/serialization/response-scale.decorator';

export type CompositionAtDate = Record<AssetClass, Decimal>;

/** Uma classe do snapshot: o valor E de que ele é feito. */
export interface ClassComposition {
  value: Decimal;
  valuation: SnapshotValuation;
  /** Posições/aplicações valorizadas a preço (ou a modelo, na renda fixa). */
  pricedPositions: number;
  /** Posições/aplicações que caíram a custo/principal por falta de preço ou série. */
  positionsAtCost: number;
}

/**
 * Composição com DATA DE CORTE, por classe, mais a idade do preço.
 *
 * Substitui o `Record<AssetClass, Decimal>` que ia para o snapshot. O valor
 * sozinho não bastava: a linha gravada precisava dizer de que ele é feito,
 * senão a série era o único lugar do projeto que mostra total de patrimônio
 * sem a composição junto.
 */
export interface DatedComposition {
  byClass: Record<AssetClass, ClassComposition>;
  /**
   * A cotação mais VELHA usada. A mais nova diria que o número é fresco
   * quando metade dele não é — mesma escolha do `oldestPriceAsOf` do total.
   */
  oldestPriceAsOf: string | null;
}

/** Classe sem posição nenhuma: zero, e os contadores dizem que não há o que valorizar. */
function emptyClass(): ClassComposition {
  return {
    value: new Decimal(0),
    valuation: SnapshotValuation.COST,
    pricedPositions: 0,
    positionsAtCost: 0,
  };
}

/**
 * O rótulo da classe a partir do que de fato entrou nela.
 *
 * `MISTA` não é caso de borda: basta um papel sem cotação. Classe vazia
 * fica no default — o valor é zero e os dois contadores em zero dizem que
 * não havia o que valorizar.
 */
function labelFor(
  priced: number,
  atCost: number,
  pricedLabel: SnapshotValuation,
): SnapshotValuation {
  if (priced > 0 && atCost > 0) return SnapshotValuation.MISTA;
  if (priced > 0) return pricedLabel;
  if (atCost > 0) return SnapshotValuation.COST;
  return SnapshotValuation.COST;
}

/** Total a mercado-modelo da renda fixa, com o aviso de cobertura junto. */
export interface FixedIncomeValuation {
  total: Decimal;
  coverageWarning: string | null;
}

export interface CompositionEntry {
  assetClass: AssetClass;
  value: string;
  percentage: string;
  /**
   * Como esta classe foi valorizada. `MISTA` quando alguns papéis da
   * classe têm cotação e outros não — o caso que um rótulo único no total
   * não consegue expressar.
   */
  valuation: 'MARKET' | 'COST' | 'MODEL' | 'MISTA';
}

/**
 * A COMPOSIÇÃO DO TOTAL, viajando no payload.
 *
 * Mesmo padrão do `answers`/`doesNotAnswer` do snapshot, e pela mesma
 * razão: **o total a mercado NUNCA será só "a mercado"**. Renda fixa não
 * tem preço de mercado (marcação a mercado de prefixado é curva de juros,
 * projeto próprio) e entra a MODELO — juros compostos até hoje. E uma
 * ação sem cotação entra a CUSTO.
 *
 * Então o número é, por construção, "ações a preço + ações sem preço a
 * custo + renda fixa a modelo". Isso não é defeito a esconder: é o que o
 * número significa, e a tela precisa poder dizer. O que ERA defeito é o
 * que existia antes desta rodada — a mesma mistura, sem nada declarando.
 */
export class PatrimonyComposition {
  /** Quantas posições entraram com preço do provedor. */
  pricedPositions: number;

  /** Quantas entraram a custo por falta de cotação. */
  positionsAtCost: number;

  /** Renda fixa está sempre a modelo; o campo existe para não parecer omissão. */
  fixedIncome: 'MODEL';

  /** A cotação mais VELHA usada, que é a que define a idade do total. */
  oldestPriceAsOf: string | null;

  answers: string;

  doesNotAnswer: string;
}

/** Patrimônio total, com a composição do número junto. */
export class PatrimonyTotal {
  @ResponseScale(MONEY_SCALE)
  total: Decimal;

  basis: PatrimonyBasis;

  composition: PatrimonyComposition;

  /** Aviso da renda fixa indexada, quando a série do CDI não alcança hoje. */
  fixedIncomeCoverageWarning: string | null;
}

/**
 * Ponto único de cálculo de patrimônio total e composição por classe —
 * reaproveitado por projection e dashboard. Nasceu duplicado dentro do
 * antigo RebalanceService e foi extraído para cá.
 */
@Injectable()
export class PatrimonyService {
  private readonly logger = new Logger(PatrimonyService.name);

  constructor(
    @InjectRepository(FixedIncomeApplication)
    private readonly fixedIncomeApplications: Repository<FixedIncomeApplication>,
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    private readonly portfolioService: PortfolioService,
    private readonly cdiSeries: CdiSeriesService,
    private readonly quotes: QuoteService,
  ) {}

  /**
   * Composição por classe A CUSTO DE AQUISIÇÃO, com DATA DE CORTE.
   *
   * É o cálculo do snapshot mensal, e ele NÃO é o mesmo de
   * `getCompositionByClass`. Duas diferenças, ambas deliberadas:
   *
   * 1. **Tem corte.** Considera só operações até `date` e aplicações
   *    ainda não resgatadas naquela data. Sem isso, gravar o snapshot de
   *    julho no dia 5 de agosto incluiria as compras de agosto.
   * 2. **Renda fixa entra pelo PRINCIPAL**, e não pelo valor com juros
   *    acumulados. `basis = COST` responde "quanto eu aportei", e juros
   *    acumulados são rendimento, não aporte. (O
   *    `getCompositionByClass` de hoje soma posições a custo COM renda
   *    fixa a valor corrente — um número misto, que é o que o dashboard
   *    mostra. A série a custo vai divergir dele, e a divergência é do
   *    dashboard.)
   *
   * Devolve as QUATRO classes sempre, zeros inclusive: classe zerada tem
   * que virar uma linha com 0, senão o gráfico interpola por cima da
   * queda.
   */
  async getCostCompositionAt(
    userId: number,
    date: string,
  ): Promise<DatedComposition> {
    const byClass: Record<AssetClass, ClassComposition> = {
      [AssetClass.ACAO]: emptyClass(),
      [AssetClass.BDR]: emptyClass(),
      [AssetClass.CRIPTO]: emptyClass(),
      [AssetClass.RENDA_FIXA]: emptyClass(),
    };

    const [operations, assets, applications] = await Promise.all([
      this.operations
        .createQueryBuilder('o')
        .where('o.userId = :userId', { userId })
        .andWhere('o.operationDate <= :date', { date })
        .getMany(),
      this.assets.find({ where: { userId } }),
      this.fixedIncomeApplications
        .createQueryBuilder('a')
        .where('a.userId = :userId', { userId })
        .andWhere('a.applicationDate <= :date', { date })
        // Resgatada DEPOIS do corte ainda estava na carteira naquele dia.
        .andWhere('(a.redemptionDate IS NULL OR a.redemptionDate > :date)', {
          date,
        })
        .getMany(),
    ]);

    const classByAsset = new Map(assets.map((a) => [a.id, a.class]));

    // Replay por par (ativo, custodiante), como o portfólio faz: preço
    // médio e custódia são fatos do par, e somar por cima disso é o que
    // dá o custo total da classe.
    // A chave do agrupamento carrega o assetId JUNTO, em vez de ser um
    // texto `assetId|custodianId` desmontado com split depois.
    //
    // Com id em texto, remontar funcionava por acaso; com id inteiro, o
    // `split` devolveria string e o `Map<number, …>` nunca casaria — toda
    // posição sumiria do snapshot de patrimônio, em silêncio. O tipo
    // agora impede a volta: não há string para reinterpretar.
    const byPair = new Map<string, { assetId: number; ops: Operation[] }>();
    for (const op of operations) {
      const key = `${op.assetId}|${op.custodianId}`;
      const group = byPair.get(key) ?? { assetId: op.assetId, ops: [] };
      group.ops.push(op);
      byPair.set(key, group);
    }

    for (const { assetId, ops } of byPair.values()) {
      const assetClass = classByAsset.get(assetId);
      if (!assetClass) continue;
      const position = calculatePosition(ops);
      byClass[assetClass].value = byClass[assetClass].value.plus(
        position.totalCost,
      );
      byClass[assetClass].positionsAtCost += 1;
    }

    for (const application of applications) {
      const rf = byClass[AssetClass.RENDA_FIXA];
      rf.value = rf.value.plus(application.principal);
      rf.positionsAtCost += 1;
    }

    // Em COST tudo é COST, INCLUSIVE a renda fixa: ela entra pelo
    // principal, e principal é o que foi aportado. Não é MODEL — MODEL é
    // juros compostos, que é rendimento e não aporte.
    for (const entry of Object.values(byClass)) {
      entry.valuation = SnapshotValuation.COST;
    }

    // Nenhum preço entrou nesta base, então não há data de preço a
    // declarar. Nulo aqui é ausência real, não omissão.
    return { byClass, oldestPriceAsOf: null };
  }

  /**
   * Composição por classe A PREÇO DE MERCADO, com data de corte.
   *
   * É o cálculo do snapshot `MARKET`, e ele mistura duas naturezas de
   * propósito — o que o torna aproximado, e o que precisa estar dito:
   *
   * - **QUANTIDADE é do corte**, replicada do ledger até o último dia do
   *   mês. Isso é exato: compra feita depois do fechamento não entra.
   * - **PREÇO é o de HOJE**, porque é o único que existe. Um preço de
   *   fechamento de mês passado não é recuperável do provedor sem série
   *   histórica, e inventá-lo seria pior.
   * - **RENDA FIXA é a modelo NA DATA DO CORTE** — e essa parte é exata,
   *   porque juros compostos são reproduzíveis: `calculateRedemption` até
   *   o último dia do mês, não até hoje.
   *
   * É por causa do preço que `MARKET` só pode gravar o mês recém-fechado
   * (ver `assertBasisAllowed`) e nunca aceita backfill: quanto mais longe
   * o mês, mais o preço de hoje mente sobre ele.
   *
   * Papel sem cotação entra A CUSTO, como em toda parte deste módulo —
   * nunca zero, nunca fora da soma.
   */
  async getMarketCompositionAt(
    userId: number,
    date: string,
  ): Promise<DatedComposition> {
    const byClass: Record<AssetClass, ClassComposition> = {
      [AssetClass.ACAO]: emptyClass(),
      [AssetClass.BDR]: emptyClass(),
      [AssetClass.CRIPTO]: emptyClass(),
      [AssetClass.RENDA_FIXA]: emptyClass(),
    };
    let oldestPriceAsOf: string | null = null;

    const [operations, assets, applications] = await Promise.all([
      this.operations
        .createQueryBuilder('o')
        .where('o.userId = :userId', { userId })
        .andWhere('o.operationDate <= :date', { date })
        .getMany(),
      this.assets.find({ where: { userId } }),
      this.fixedIncomeApplications
        .createQueryBuilder('a')
        .where('a.userId = :userId', { userId })
        .andWhere('a.applicationDate <= :date', { date })
        .andWhere('(a.redemptionDate IS NULL OR a.redemptionDate > :date)', {
          date,
        })
        .getMany(),
    ]);

    const assetById = new Map(assets.map((a) => [a.id, a]));
    const quotes = await this.quotes.getQuotes(assets.map((a) => a.ticker));

    const byPair = new Map<string, { assetId: number; ops: Operation[] }>();
    for (const op of operations) {
      const key = `${op.assetId}|${op.custodianId}`;
      const group = byPair.get(key) ?? { assetId: op.assetId, ops: [] };
      group.ops.push(op);
      byPair.set(key, group);
    }

    for (const { assetId, ops } of byPair.values()) {
      const asset = assetById.get(assetId);
      if (!asset) continue;
      const position = calculatePosition(ops);
      const quote = quotes.get(asset.ticker.toUpperCase());
      const entry = byClass[asset.class];

      if (quote) {
        entry.value = entry.value.plus(position.quantity.times(quote.price));
        entry.pricedPositions += 1;
        // A MAIS VELHA, não a mais nova: a mais nova diria que o número é
        // fresco quando metade dele não é.
        const quotedOn = quote.quotedAt.toISOString().slice(0, 10);
        if (!oldestPriceAsOf || quotedOn < oldestPriceAsOf) {
          oldestPriceAsOf = quotedOn;
        }
      } else {
        // Preço ausente NUNCA vira zero e NUNCA some com a linha: a
        // posição é fato do ledger. Entra a custo, e o contador é o que
        // faz a classe sair como MISTA em vez de passar por cotada.
        entry.value = entry.value.plus(position.totalCost);
        entry.positionsAtCost += 1;
      }
    }

    // Renda fixa a MODELO na data do corte: reproduzível, ao contrário do
    // preço de ação. Aplicação em RESOLVED usa a taxa contratada; a
    // indexada precisa da série, e sem ela cai no principal.
    const specs = await this.resolveYields(applications, date);
    const rf = byClass[AssetClass.RENDA_FIXA];
    applications.forEach((app, index) => {
      const spec = specs[index];
      if (spec) {
        rf.value = rf.value.plus(
          calculateRedemption({
            paperType: app.paperType,
            principal: app.principal,
            applicationDate: app.applicationDate,
            redemptionDate: date,
            yieldSpec: spec,
          }).grossValue,
        );
        rf.pricedPositions += 1;
      } else {
        // Indexada sem série cai no PRINCIPAL — que é custo, não modelo.
        // Contar como MODEL faria a classe passar por apurada, e o
        // rendimento que falta sumiria sem nada acusando.
        rf.value = rf.value.plus(app.principal);
        rf.positionsAtCost += 1;
      }
    });

    for (const assetClass of [
      AssetClass.ACAO,
      AssetClass.BDR,
      AssetClass.CRIPTO,
    ]) {
      const entry = byClass[assetClass];
      entry.valuation = labelFor(
        entry.pricedPositions,
        entry.positionsAtCost,
        SnapshotValuation.MARKET,
      );
    }
    // Renda fixa nunca é MARKET: não há preço de mercado para ela, e
    // marcação a mercado de prefixado é curva de juros, projeto próprio.
    rf.valuation = labelFor(
      rf.pricedPositions,
      rf.positionsAtCost,
      SnapshotValuation.MODEL,
    );

    return { byClass, oldestPriceAsOf };
  }

  /** Data da primeira movimentação do usuário, ou null se não houver. */
  async getFirstMovementDate(userId: number): Promise<string | null> {
    const [firstOperation, firstApplication] = await Promise.all([
      this.operations.findOne({
        where: { userId },
        order: { operationDate: 'ASC' },
      }),
      this.fixedIncomeApplications.findOne({
        where: { userId },
        order: { applicationDate: 'ASC' },
      }),
    ]);

    const dates = [
      firstOperation?.operationDate,
      firstApplication?.applicationDate,
    ].filter((date): date is string => Boolean(date));

    return dates.length === 0 ? null : dates.sort()[0];
  }

  /**
   * Soma "a mercado-modelo" (`calculateRedemption` com a data de hoje, sem
   * persistir) de todas as aplicações ATIVAS, mais o aviso de cobertura
   * quando alguma aplicação indexada não pôde ser apurada até hoje.
   *
   * ---
   * POR QUE AQUI A SÉRIE INDISPONÍVEL NÃO VIRA 503
   *
   * Nas rotas de renda fixa o rendimento É a resposta, e servir um número
   * curto seria servir a resposta errada — por isso lá o
   * `CdiSeriesService` estoura e o resgate é recusado.
   *
   * No patrimônio o número é UM BLOCO da tela Início, e derrubar o
   * dashboard inteiro porque o Banco Central não respondeu seria trocar um
   * defeito pequeno por um grande — mesma escolha que `getTaxLastMonth` já
   * fazia com a apuração do mês anterior.
   *
   * O que NÃO se faz aqui é o silêncio: a aplicação indexada sem série cai
   * no PRINCIPAL (nunca em zero, nunca sumindo da soma) e o aviso viaja
   * com o dado até `/dashboard/summary`. Patrimônio a menos sem ninguém
   * dizer é o defeito que este projeto recusa desde o Bloco 3.
   */
  async getFixedIncomeValuation(userId: number): Promise<FixedIncomeValuation> {
    const applications = await this.fixedIncomeApplications.find({
      where: { userId, status: FixedIncomeStatus.ATIVA },
    });
    const today = new Date().toISOString().slice(0, 10);

    const specs = await this.resolveYields(applications, today);

    let total = new Decimal(0);
    const valuedThrough: { date: string | null } = { date: null };
    let incomplete = 0;

    applications.forEach((app, index) => {
      const spec = specs[index];
      if (spec === null) {
        // Sem série nenhuma: vale o principal, e o aviso diz isso.
        total = total.plus(app.principal);
        incomplete += 1;
        return;
      }

      const result = calculateRedemption({
        paperType: app.paperType,
        principal: app.principal,
        applicationDate: app.applicationDate,
        redemptionDate: today,
        yieldSpec: spec,
      });
      total = total.plus(result.grossValue);

      if (
        spec.mode === FixedIncomeRateMode.INDEXED &&
        !spec.coverage.complete
      ) {
        incomplete += 1;
        valuedThrough.date = spec.coverage.coveredThrough;
      }
    });

    return {
      total,
      coverageWarning:
        incomplete === 0
          ? null
          : `${incomplete} aplicação(ões) indexada(s) ao CDI não pôde(ram) ser ` +
            `apurada(s) até ${today}` +
            (valuedThrough.date
              ? `: a série está publicada até ${valuedThrough.date}`
              : '') +
            `. O valor mostrado é o apurado até onde a série alcança — nada foi ` +
            `estimado, e ele tende a subir quando as taxas restantes saírem.`,
    };
  }

  /** Compatibilidade: só o total, sem o aviso. */
  async getFixedIncomeCurrentValue(userId: number): Promise<Decimal> {
    return (await this.getFixedIncomeValuation(userId)).total;
  }

  /**
   * Resolve o fator de cada aplicação, com UMA consulta de série para
   * todas as indexadas — a janela mais larga cobre todas, e cada
   * aplicação recorta a sua em memória. Uma chamada por aplicação faria a
   * tela Início bater N vezes no Banco Central.
   *
   * Devolve `null` na posição da aplicação que não pôde ser apurada.
   */
  private async resolveYields(
    applications: FixedIncomeApplication[],
    today: string,
  ): Promise<(RedemptionYield | null)[]> {
    const indexed = applications.filter(
      (app) => app.rateMode === FixedIncomeRateMode.INDEXED,
    );

    let window: Awaited<ReturnType<CdiSeriesService['window']>> | null = null;
    if (indexed.length > 0) {
      const earliest = indexed
        .map((app) => app.applicationDate)
        .reduce((acc, date) => (date < acc ? date : acc));
      try {
        window = await this.cdiSeries.window(earliest, addDays(today, -1));
      } catch (error) {
        this.logger.warn(
          `Série do CDI indisponível para o patrimônio: ${(error as Error).message}`,
        );
      }
    }

    return applications.map((app) => {
      if (app.rateMode === FixedIncomeRateMode.RESOLVED) {
        return app.contractedRate
          ? {
              mode: FixedIncomeRateMode.RESOLVED as const,
              contractedRate: app.contractedRate,
            }
          : null;
      }

      if (!window || !app.indexPercentage) return null;

      const rates = window.rates.filter(
        (rate) => rate.referenceDate >= app.applicationDate,
      );

      return {
        mode: FixedIncomeRateMode.INDEXED as const,
        growthFactor: compoundFactor(rates, app.indexPercentage),
        coverage: {
          ...window.coverage,
          from: app.applicationDate,
          businessDays: rates.length,
        },
      };
    });
  }

  /**
   * O PATRIMÔNIO DE AGORA, com a composição do número junto.
   *
   * ---
   * O QUE MUDOU, E POR QUE PRECISAVA MUDAR
   *
   * Antes desta rodada este método somava `position.totalCost` (CUSTO) com
   * renda fixa a valor corrente (MODELO) e devolvia um `Decimal` seco. Era
   * um número MISTO sem nada dizendo — e o próprio registro do Bloco 3e
   * já apontava isso como "achado incômodo".
   *
   * Enquanto não havia cotação, o misto era o único número possível. Com
   * cotação, ele vira ESCOLHA — e escolha indefensável, porque o preço
   * está ali do lado. Por isso o conserto entrou junto com o preço, e não
   * depois: descobrir isso depois é o que transformaria a cotação numa
   * refatoração surpresa.
   *
   * O total continua misto, e continuará: renda fixa não tem preço de
   * mercado, e ação sem cotação entra a custo. O que deixou de ser misto é
   * o SILÊNCIO — `composition` diz exatamente quantas linhas entraram de
   * cada jeito e qual é a cotação mais velha.
   */
  async getCurrentTotal(userId: string | number): Promise<PatrimonyTotal> {
    const [positions, fixedIncome] = await Promise.all([
      this.portfolioService.listPositions(userId as number, false),
      this.getFixedIncomeValuation(userId as number),
    ]);

    let total = fixedIncome.total;
    let priced = 0;
    let atCost = 0;
    let oldest: string | null = null;

    for (const position of positions) {
      if (position.valuation === PositionValuation.MARKET) {
        // `marketValue` não é null aqui — o enum é derivado dele.
        total = total.plus(position.marketValue!);
        priced += 1;
        if (position.priceAsOf && (!oldest || position.priceAsOf < oldest)) {
          oldest = position.priceAsOf;
        }
      } else {
        // Sem cotação, vale o CUSTO. Nunca zero, nunca fora da soma: a
        // posição é fato do ledger e some-la esconderia patrimônio.
        total = total.plus(position.totalCost);
        atCost += 1;
      }
    }

    const composition = new PatrimonyComposition();
    composition.pricedPositions = priced;
    composition.positionsAtCost = atCost;
    composition.fixedIncome = 'MODEL';
    composition.oldestPriceAsOf = oldest;
    composition.answers =
      atCost === 0
        ? 'Quanto meu patrimônio vale hoje — ações a preço de mercado e ' +
          'renda fixa a modelo (juros compostos até hoje)'
        : `Quanto meu patrimônio vale hoje, com ${atCost} posição(ões) ` +
          'entrando a CUSTO por falta de cotação, e renda fixa a modelo';
    composition.doesNotAnswer =
      'Quanto eu aportei — para isso, a série de patrimônio na base a ' +
      'custo. E não responde marcação a mercado de renda fixa, que exigiria ' +
      'curva de juros.';

    const result = new PatrimonyTotal();
    result.total = total;
    result.basis = PatrimonyBasis.MARKET;
    result.composition = composition;
    result.fixedIncomeCoverageWarning = fixedIncome.coverageWarning;
    return result;
  }

  /**
   * Composição por classe, com o rótulo de valorização POR CLASSE.
   *
   * O rótulo não é decorativo: numa carteira com PETR4 cotada e um papel
   * sem cotação, a classe AÇÃO fica `MISTA` — e um rótulo único no total
   * não conseguiria dizer isso. Renda fixa é sempre `MODEL`.
   */
  async getCompositionByClass(userId: number): Promise<CompositionEntry[]> {
    const [positions, fixedIncomeValue] = await Promise.all([
      this.portfolioService.listPositions(userId, false),
      this.getFixedIncomeCurrentValue(userId),
    ]);

    const byClass = new Map<AssetClass, Decimal>();
    const marks = new Map<AssetClass, Set<string>>();

    for (const p of positions) {
      const priced = p.valuation === PositionValuation.MARKET;
      const value = priced ? p.marketValue! : p.totalCost;
      byClass.set(
        p.asset.class,
        (byClass.get(p.asset.class) ?? new Decimal(0)).plus(value),
      );
      const set = marks.get(p.asset.class) ?? new Set<string>();
      set.add(priced ? 'MARKET' : 'COST');
      marks.set(p.asset.class, set);
    }

    if (fixedIncomeValue.greaterThan(0)) {
      byClass.set(
        AssetClass.RENDA_FIXA,
        (byClass.get(AssetClass.RENDA_FIXA) ?? new Decimal(0)).plus(
          fixedIncomeValue,
        ),
      );
      marks.set(AssetClass.RENDA_FIXA, new Set(['MODEL']));
    }

    const total = [...byClass.values()].reduce(
      (acc, v) => acc.plus(v),
      new Decimal(0),
    );

    return [...byClass.entries()].map(([assetClass, value]) => {
      const kinds = marks.get(assetClass) ?? new Set<string>();
      const valuation =
        kinds.size > 1
          ? 'MISTA'
          : ((kinds.values().next().value ?? 'COST') as
              'MARKET' | 'COST' | 'MODEL');

      return {
        assetClass,
        value: value.toFixed(2),
        percentage: total.isZero()
          ? '0.00'
          : value.times(100).dividedBy(total).toFixed(2),
        valuation,
      };
    });
  }
}
