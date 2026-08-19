import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { AllocationTarget } from './entities/allocation-target.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import {
  PortfolioService,
  PortfolioPosition,
} from '../portfolio/portfolio.service';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { CreateAllocationTargetDto } from './dto/create-allocation-target.dto';
import { UpdateAllocationTargetDto } from './dto/update-allocation-target.dto';
import {
  computeRebalance,
  TargetBucket,
} from './utils/rebalance-calculator.util';
import {
  ConcentrationAlert,
  RebalanceRecommendation,
  RebalanceSimulationResult,
} from './rebalance.types';

const DEFAULT_CONCENTRATION_THRESHOLD = new Decimal('50.00');

@Injectable()
export class RebalanceService {
  constructor(
    @InjectRepository(AllocationTarget)
    private readonly targets: Repository<AllocationTarget>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    private readonly portfolioService: PortfolioService,
    private readonly patrimonyService: PatrimonyService,
  ) {}

  async create(
    userId: string,
    dto: CreateAllocationTargetDto,
  ): Promise<AllocationTarget> {
    this.assertExactlyOneOfAssetOrClass(dto);

    if (dto.assetId) {
      const asset = await this.assets.findOne({
        where: { id: dto.assetId, userId },
      });
      if (!asset) throw new NotFoundException('Ativo não encontrado');
    }

    const targetPercentage = new Decimal(dto.targetPercentage);
    this.assertValidPercentage(targetPercentage);
    await this.assertDuplicateAbsent(userId, dto);
    await this.assertSumWithinLimit(userId, targetPercentage);

    const target = this.targets.create({
      userId,
      assetId: dto.assetId ?? null,
      assetClass: dto.assetClass ?? null,
      targetPercentage,
    });
    return this.targets.save(target);
  }

  /**
   * As uniques parciais `uq_allocation_target_user_asset` e
   * `uq_allocation_target_user_class` já impedem a duplicata no banco — mas
   * sozinhas devolviam 500 genérico. Esta checagem existe pela MENSAGEM
   * (dizer o que colidiu); a garantia continua sendo do índice, e o
   * UniqueViolationFilter cobre a corrida entre duas requisições que passem
   * as duas por aqui.
   *
   * `update` não precisa da mesma checagem: lá só o percentual muda —
   * trocar assetId/assetClass seria outra meta, e o DTO não permite.
   */
  private async assertDuplicateAbsent(
    userId: string,
    dto: CreateAllocationTargetDto,
  ): Promise<void> {
    if (dto.assetId) {
      const existing = await this.targets.findOne({
        where: { userId, assetId: dto.assetId },
      });
      if (existing) {
        throw new ConflictException(
          'Já existe uma meta de alocação para esse ativo. Edite a meta ' +
            'existente em vez de criar outra.',
        );
      }
      return;
    }

    const existing = await this.targets.findOne({
      where: { userId, assetClass: dto.assetClass },
    });
    if (existing) {
      throw new ConflictException(
        `Já existe uma meta de alocação para a classe ${dto.assetClass}. ` +
          'Edite a meta existente em vez de criar outra.',
      );
    }
  }

  findAll(userId: string): Promise<AllocationTarget[]> {
    return this.targets.find({
      where: { userId },
      order: { createdAt: 'ASC' },
    });
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateAllocationTargetDto,
  ): Promise<AllocationTarget> {
    const target = await this.findOne(id, userId);
    const targetPercentage = new Decimal(dto.targetPercentage);
    this.assertValidPercentage(targetPercentage);
    await this.assertSumWithinLimit(userId, targetPercentage, id);

    target.targetPercentage = targetPercentage;
    return this.targets.save(target);
  }

  async remove(id: string, userId: string): Promise<void> {
    await this.findOne(id, userId);
    await this.targets.delete({ id, userId });
  }

  async simulate(
    userId: string,
    contributionAmount: Decimal,
    concentrationThresholdPercentage: Decimal = DEFAULT_CONCENTRATION_THRESHOLD,
  ): Promise<RebalanceSimulationResult> {
    const targets = await this.findAll(userId);
    const positions = await this.portfolioService.listPositions(userId, false);
    const fixedIncomeValue =
      await this.patrimonyService.getFixedIncomeCurrentValue(userId);

    const assetTargetIds = new Set(
      targets.filter((t) => t.assetId).map((t) => t.assetId!),
    );
    // busca de uma vez todos os Assets referenciados por metas por ativo — evita
    // N+1 e cobre o caso de o ativo ter gap positivo mas nenhuma posição atual
    const targetedAssets =
      assetTargetIds.size > 0
        ? await this.assets.find({
            where: { id: In([...assetTargetIds]), userId },
          })
        : [];
    const assetById = new Map(targetedAssets.map((a) => [a.id, a]));

    const positionsValue = positions.reduce(
      (acc, p) => acc.plus(p.totalCost),
      new Decimal(0),
    );
    const currentTotalPatrimony = positionsValue.plus(fixedIncomeValue);

    const buckets: TargetBucket[] = targets.map((t) => ({
      targetId: t.id,
      targetPercentage: t.targetPercentage,
      currentValue: t.assetId
        ? this.valueForAsset(positions, t.assetId)
        : t.assetClass === AssetClass.RENDA_FIXA
          ? fixedIncomeValue
          : this.valueForClass(positions, t.assetClass!, assetTargetIds),
    }));

    const calculation = computeRebalance(
      currentTotalPatrimony,
      contributionAmount,
      concentrationThresholdPercentage,
      buckets,
    );

    const recommendations: RebalanceRecommendation[] = [];
    const alerts: ConcentrationAlert[] = [];

    for (const bucketResult of calculation.buckets) {
      const target = targets.find((t) => t.id === bucketResult.targetId)!;
      const assetClass = target.assetId
        ? assetById.get(target.assetId)!.class
        : target.assetClass!;
      const assetTicker = target.assetId
        ? assetById.get(target.assetId)!.ticker
        : null;

      if (bucketResult.isConcentrationAlert) {
        alerts.push({
          assetClass,
          assetId: target.assetId,
          assetTicker,
          targetPercentage: bucketResult.targetPercentage.toFixed(2),
          currentValue: bucketResult.currentValue.toFixed(2),
          targetValue: bucketResult.targetValue.toFixed(2),
          excessPercentage: bucketResult.excessPercentage!.toFixed(2),
        });
        continue;
      }

      if (bucketResult.suggestedAmount.lessThanOrEqualTo(0)) continue;

      recommendations.push(
        ...this.buildRecommendationsForBucket(
          target,
          assetClass,
          assetTicker,
          bucketResult,
          positions,
          assetTargetIds,
        ),
      );
    }

    return {
      currentTotalPatrimony: currentTotalPatrimony.toFixed(2),
      contributionAmount: contributionAmount.toFixed(2),
      newTotalPatrimony: calculation.newTotalPatrimony.toFixed(2),
      totalAllocatedTargetPercentage:
        calculation.totalAllocatedTargetPercentage.toFixed(2),
      unallocatedAmount: calculation.unallocatedAmount.toFixed(2),
      recommendations,
      alerts,
    };
  }

  private buildRecommendationsForBucket(
    target: AllocationTarget,
    assetClass: AssetClass,
    assetTicker: string | null,
    bucketResult: {
      targetPercentage: Decimal;
      currentValue: Decimal;
      targetValue: Decimal;
      gap: Decimal;
      suggestedAmount: Decimal;
    },
    positions: PortfolioPosition[],
    assetTargetIds: Set<string>,
  ): RebalanceRecommendation[] {
    const base = {
      assetClass,
      targetPercentage: bucketResult.targetPercentage.toFixed(2),
      currentValue: bucketResult.currentValue.toFixed(2),
      targetValue: bucketResult.targetValue.toFixed(2),
      gap: bucketResult.gap.toFixed(2),
    };

    // meta por ativo específico
    if (target.assetId) {
      return [
        {
          ...base,
          assetId: target.assetId,
          assetTicker,
          suggestedAmount: bucketResult.suggestedAmount.toFixed(2),
          note: null,
        },
      ];
    }

    // meta de classe RENDA_FIXA — nunca aponta pra uma aplicação existente
    if (assetClass === AssetClass.RENDA_FIXA) {
      return [
        {
          ...base,
          assetId: null,
          assetTicker: null,
          suggestedAmount: bucketResult.suggestedAmount.toFixed(2),
          note: 'Aportar em nova aplicação de renda fixa (CDB/LCI/LCA) — não há um ativo reutilizável para apontar.',
        },
      ];
    }

    // meta de classe ACAO/BDR/CRIPTO: distribui entre ativos existentes na classe
    const byAsset = this.groupClassValueByAsset(
      positions,
      assetClass,
      assetTargetIds,
    );
    const totalInClass = [...byAsset.values()].reduce(
      (acc, v) => acc.plus(v),
      new Decimal(0),
    );

    if (totalInClass.isZero()) {
      return [
        {
          ...base,
          assetId: null,
          assetTicker: null,
          suggestedAmount: bucketResult.suggestedAmount.toFixed(2),
          note: 'Nenhuma posição atual nesta classe — escolha o ativo para iniciar a alocação.',
        },
      ];
    }

    const recommendations: RebalanceRecommendation[] = [];
    for (const [assetId, value] of byAsset) {
      const share = bucketResult.suggestedAmount
        .times(value)
        .dividedBy(totalInClass);
      if (share.lessThanOrEqualTo(0)) continue;
      const position = positions.find((p) => p.asset.id === assetId)!;
      recommendations.push({
        ...base,
        assetId,
        assetTicker: position.asset.ticker,
        suggestedAmount: share.toFixed(2),
        note: null,
      });
    }
    return recommendations;
  }

  private valueForAsset(
    positions: PortfolioPosition[],
    assetId: string,
  ): Decimal {
    return positions
      .filter((p) => p.asset.id === assetId)
      .reduce((acc, p) => acc.plus(p.totalCost), new Decimal(0));
  }

  private valueForClass(
    positions: PortfolioPosition[],
    assetClass: AssetClass,
    excludedAssetIds: Set<string>,
  ): Decimal {
    return positions
      .filter(
        (p) =>
          p.asset.class === assetClass && !excludedAssetIds.has(p.asset.id),
      )
      .reduce((acc, p) => acc.plus(p.totalCost), new Decimal(0));
  }

  private groupClassValueByAsset(
    positions: PortfolioPosition[],
    assetClass: AssetClass,
    excludedAssetIds: Set<string>,
  ): Map<string, Decimal> {
    const byAsset = new Map<string, Decimal>();
    for (const p of positions) {
      if (p.asset.class !== assetClass || excludedAssetIds.has(p.asset.id))
        continue;
      byAsset.set(
        p.asset.id,
        (byAsset.get(p.asset.id) ?? new Decimal(0)).plus(p.totalCost),
      );
    }
    return byAsset;
  }

  private async findOne(id: string, userId: string): Promise<AllocationTarget> {
    const target = await this.targets.findOne({ where: { id, userId } });
    if (!target) throw new NotFoundException('Meta de alocação não encontrada');
    return target;
  }

  private assertExactlyOneOfAssetOrClass(dto: CreateAllocationTargetDto): void {
    const hasAsset = !!dto.assetId;
    const hasClass = !!dto.assetClass;
    if (hasAsset === hasClass) {
      throw new BadRequestException(
        'Informe exatamente um de assetId ou assetClass, nunca os dois nem nenhum',
      );
    }
  }

  private assertValidPercentage(percentage: Decimal): void {
    if (percentage.lessThanOrEqualTo(0) || percentage.greaterThan(100)) {
      throw new BadRequestException(
        'targetPercentage deve estar entre 0 (exclusivo) e 100',
      );
    }
  }

  private async assertSumWithinLimit(
    userId: string,
    newPercentage: Decimal,
    excludeTargetId?: string,
  ): Promise<void> {
    const existing = await this.targets.find({ where: { userId } });
    const sum = existing
      .filter((t) => t.id !== excludeTargetId)
      .reduce((acc, t) => acc.plus(t.targetPercentage), new Decimal(0))
      .plus(newPercentage);

    if (sum.greaterThan(100)) {
      throw new BadRequestException(
        `A soma das metas ativas ultrapassaria 100% (ficaria em ${sum.toFixed(2)}%)`,
      );
    }
  }
}
