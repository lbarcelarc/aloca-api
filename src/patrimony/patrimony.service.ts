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
import { compoundFactor } from '../market-data/utils/compound-factor.util';
import { addDays } from '../market-data/utils/date-window.util';
import { PortfolioService } from '../portfolio/portfolio.service';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { calculatePosition } from '../operations/utils/position-calculator.util';

export type CompositionAtDate = Record<AssetClass, Decimal>;

/** Total a mercado-modelo da renda fixa, com o aviso de cobertura junto. */
export interface FixedIncomeValuation {
  total: Decimal;
  coverageWarning: string | null;
}

export interface CompositionEntry {
  assetClass: AssetClass;
  value: string;
  percentage: string;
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
  ): Promise<CompositionAtDate> {
    const composition = {
      [AssetClass.ACAO]: new Decimal(0),
      [AssetClass.BDR]: new Decimal(0),
      [AssetClass.CRIPTO]: new Decimal(0),
      [AssetClass.RENDA_FIXA]: new Decimal(0),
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
      composition[assetClass] = composition[assetClass].plus(
        position.totalCost,
      );
    }

    for (const application of applications) {
      composition[AssetClass.RENDA_FIXA] = composition[
        AssetClass.RENDA_FIXA
      ].plus(application.principal);
    }

    return composition;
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

  /** Posições (ações/BDR/cripto) + renda fixa a mercado-modelo. */
  async getCurrentTotal(userId: number): Promise<Decimal> {
    const [positions, fixedIncomeValue] = await Promise.all([
      this.portfolioService.listPositions(userId, false),
      this.getFixedIncomeCurrentValue(userId),
    ]);
    const positionsValue = positions.reduce(
      (acc, p) => acc.plus(p.totalCost),
      new Decimal(0),
    );
    return positionsValue.plus(fixedIncomeValue);
  }

  async getCompositionByClass(userId: number): Promise<CompositionEntry[]> {
    const [positions, fixedIncomeValue] = await Promise.all([
      this.portfolioService.listPositions(userId, false),
      this.getFixedIncomeCurrentValue(userId),
    ]);

    const byClass = new Map<AssetClass, Decimal>();
    for (const p of positions) {
      byClass.set(
        p.asset.class,
        (byClass.get(p.asset.class) ?? new Decimal(0)).plus(p.totalCost),
      );
    }
    if (fixedIncomeValue.greaterThan(0)) {
      byClass.set(
        AssetClass.RENDA_FIXA,
        (byClass.get(AssetClass.RENDA_FIXA) ?? new Decimal(0)).plus(
          fixedIncomeValue,
        ),
      );
    }

    const total = [...byClass.values()].reduce(
      (acc, v) => acc.plus(v),
      new Decimal(0),
    );

    return [...byClass.entries()].map(([assetClass, value]) => ({
      assetClass,
      value: value.toFixed(2),
      percentage: total.isZero()
        ? '0.00'
        : value.times(100).dividedBy(total).toFixed(2),
    }));
  }
}
