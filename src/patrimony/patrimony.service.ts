import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  FixedIncomeApplication,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';
import { calculateRedemption } from '../fixed-income/utils/redemption-calculator.util';
import { PortfolioService } from '../portfolio/portfolio.service';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { calculatePosition } from '../operations/utils/position-calculator.util';

export type CompositionAtDate = Record<AssetClass, Decimal>;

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
  constructor(
    @InjectRepository(FixedIncomeApplication)
    private readonly fixedIncomeApplications: Repository<FixedIncomeApplication>,
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    private readonly portfolioService: PortfolioService,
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
    userId: string,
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
    const byPair = new Map<string, Operation[]>();
    for (const op of operations) {
      const key = `${op.assetId}|${op.custodianId}`;
      byPair.set(key, [...(byPair.get(key) ?? []), op]);
    }

    for (const [key, ops] of byPair) {
      const assetId = key.split('|')[0];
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
  async getFirstMovementDate(userId: string): Promise<string | null> {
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

  /** Soma "a mercado-modelo" (calculateRedemption com data de hoje, sem persistir) de todas as aplicações ATIVAS. */
  async getFixedIncomeCurrentValue(userId: string): Promise<Decimal> {
    const applications = await this.fixedIncomeApplications.find({
      where: { userId, status: FixedIncomeStatus.ATIVA },
    });
    const today = new Date().toISOString().slice(0, 10);

    return applications.reduce((acc, app) => {
      const result = calculateRedemption({
        paperType: app.paperType,
        principal: app.principal,
        contractedRate: app.contractedRate,
        applicationDate: app.applicationDate,
        redemptionDate: today,
      });
      return acc.plus(result.grossValue);
    }, new Decimal(0));
  }

  /** Posições (ações/BDR/cripto) + renda fixa a mercado-modelo. */
  async getCurrentTotal(userId: string): Promise<Decimal> {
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

  /** Soma "a mercado-modelo" de um conjunto já filtrado de aplicações. */
  private sumFixedIncomeAtModelPrice(
    applications: FixedIncomeApplication[],
  ): Decimal {
    const today = new Date().toISOString().slice(0, 10);
    return applications.reduce((acc, app) => {
      const result = calculateRedemption({
        paperType: app.paperType,
        principal: app.principal,
        contractedRate: app.contractedRate,
        applicationDate: app.applicationDate,
        redemptionDate: today,
      });
      return acc.plus(result.grossValue);
    }, new Decimal(0));
  }

  async getCompositionByClass(userId: string): Promise<CompositionEntry[]> {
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
