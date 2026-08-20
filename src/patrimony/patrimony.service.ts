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
import { PositionWalletAssignment } from '../wallets/entities/position-wallet-assignment.entity';
import {
  pairKey,
  positionsInWallet,
  walletIdByPair,
} from '../wallets/utils/wallet-lens.util';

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
    private readonly portfolioService: PortfolioService,
    /**
     * Repositório, não `WalletsService`: injetar o service criaria o ciclo
     * Wallets → Patrimony → Wallets, já que a listagem de carteiras pede os
     * totais daqui. Ler a tabela de atribuições direto mantém o grafo de
     * módulos sem ciclo e segue o que o próprio WalletsModule já faz com
     * FixedIncomeApplication.
     */
    @InjectRepository(PositionWalletAssignment)
    private readonly assignments: Repository<PositionWalletAssignment>,
  ) {}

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

  /**
   * Patrimônio de uma carteira (pote): posições atribuídas a ela + aplicações
   * de renda fixa daquela carteira. É o valor que resolve o earmarking — ao
   * contrário do patrimônio total, dois potes distintos nunca contam o mesmo
   * real duas vezes, porque uma posição pertence a exatamente uma carteira.
   */
  async getTotalByWallet(userId: string, walletId: string): Promise<Decimal> {
    const [positions, assignments, applications] = await Promise.all([
      this.portfolioService.listPositions(userId, false),
      this.assignments.find({ where: { userId, walletId } }),
      this.fixedIncomeApplications.find({
        where: { userId, walletId, status: FixedIncomeStatus.ATIVA },
      }),
    ]);

    // A lente age sobre as posições JÁ CALCULADAS — ver wallet-lens.util.ts.
    const positionsValue = positionsInWallet(positions, assignments).reduce(
      (acc, p) => acc.plus(p.totalCost),
      new Decimal(0),
    );

    return positionsValue.plus(this.sumFixedIncomeAtModelPrice(applications));
  }

  /**
   * Patrimônio de TODAS as carteiras de uma vez, para a listagem.
   *
   * Não é um laço sobre `getTotalByWallet`, e a diferença não é a que
   * parece à primeira vista. O replay do ledger acontece uma vez por
   * posição em qualquer um dos dois caminhos — cada par (ativo,
   * custodiante) pertence a exatamente uma carteira, então nenhuma
   * posição é recalculada. O que o passe único evita são as queries
   * repetidas de contorno: `listPositions` levanta os pares do usuário
   * inteiro antes de filtrar por carteira, e cada chamada refaz também a
   * leitura das atribuições e das aplicações. No laço isso custa
   * `3N + 3P` queries para N carteiras e P posições; aqui, `3 + 3P`.
   *
   * Carteira sem conteúdo não aparece no mapa — quem chama decide se isso
   * vira zero na resposta.
   */
  async getTotalsByWallet(userId: string): Promise<Map<string, Decimal>> {
    const [positions, assignments, applications] = await Promise.all([
      this.portfolioService.listPositions(userId, false),
      this.assignments.find({ where: { userId } }),
      this.fixedIncomeApplications.find({
        where: { userId, status: FixedIncomeStatus.ATIVA },
      }),
    ]);

    const walletByPair = walletIdByPair(assignments);

    const totals = new Map<string, Decimal>();
    const add = (walletId: string, value: Decimal) => {
      totals.set(
        walletId,
        (totals.get(walletId) ?? new Decimal(0)).plus(value),
      );
    };

    for (const position of positions) {
      const walletId = walletByPair.get(
        pairKey(position.asset.id, position.custodian.id),
      );
      // Posição sem atribuição não existe pelo desenho da 6b (toda operation
      // passa por ensureAssignment), mas somá-la a uma carteira arbitrária
      // seria pior do que deixá-la fora de um total organizacional.
      if (!walletId) continue;
      add(walletId, position.totalCost);
    }

    for (const application of applications) {
      add(application.walletId, this.sumFixedIncomeAtModelPrice([application]));
    }

    return totals;
  }

  /** Patrimônio lastreado numa corretora/custodiante específico (posições + renda fixa daquele custodiante). */
  async getTotalByCustodian(
    userId: string,
    custodianId: string,
  ): Promise<Decimal> {
    const [positions, applications] = await Promise.all([
      this.portfolioService.listPositions(userId, false),
      this.fixedIncomeApplications.find({
        where: { userId, custodianId, status: FixedIncomeStatus.ATIVA },
      }),
    ]);

    const positionsValue = positions
      .filter((p) => p.custodian.id === custodianId)
      .reduce((acc, p) => acc.plus(p.totalCost), new Decimal(0));

    return positionsValue.plus(this.sumFixedIncomeAtModelPrice(applications));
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
