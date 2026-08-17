import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Operation } from '../operations/entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import {
  TaxAssetClass,
  TaxMonthlyAssessment,
} from './entities/tax-monthly-assessment.entity';
import { buildDayTradeSet } from './utils/day-trade.util';
import { extractSaleEvents, SaleEvent } from './utils/sale-extraction.util';
import { computeMonthlyAssessments } from './utils/monthly-assessment.util';

/** Ações e BDRs são a mesma classe fiscal nesta fase. */
const STOCK_ASSET_CLASSES = [AssetClass.ACAO, AssetClass.BDR];

@Injectable()
export class TaxService {
  constructor(
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    @InjectRepository(TaxMonthlyAssessment)
    private readonly assessments: Repository<TaxMonthlyAssessment>,
  ) {}

  /**
   * Recalcula a apuração de ganho de capital em ações/BDR do usuário a partir
   * do zero (replay completo do ledger de operations) e sincroniza a tabela
   * de apuração mensal (upsert dos meses ativos, remoção dos que deixaram de
   * ter venda). Chamado internamente por toda consulta, para nunca servir
   * dado dessincronizado do ledger.
   */
  async recalculate(userId: string): Promise<TaxMonthlyAssessment[]> {
    const stockAssets = await this.assets.find({
      where: { userId, class: In(STOCK_ASSET_CLASSES) },
    });
    if (stockAssets.length === 0) {
      await this.pruneAll(userId);
      return [];
    }

    const assetIds = stockAssets.map((a) => a.id);
    const allOperations = await this.operations.find({
      where: { userId, assetId: In(assetIds) },
    });

    const dayTradeSet = buildDayTradeSet(allOperations);

    const byPair = new Map<string, Operation[]>();
    for (const op of allOperations) {
      const key = `${op.assetId}|${op.custodianId}`;
      if (!byPair.has(key)) byPair.set(key, []);
      byPair.get(key)!.push(op);
    }

    const sales: SaleEvent[] = [];
    for (const pairOperations of byPair.values()) {
      sales.push(...extractSaleEvents(pairOperations, dayTradeSet));
    }

    const results = computeMonthlyAssessments(sales);

    const saved: TaxMonthlyAssessment[] = [];
    for (const result of results) {
      let row = await this.assessments.findOne({
        where: {
          userId,
          referenceMonth: result.referenceMonth,
          assetClass: TaxAssetClass.ACOES,
          modality: result.modality,
        },
      });
      if (!row) {
        row = this.assessments.create({
          userId,
          assetClass: TaxAssetClass.ACOES,
          referenceMonth: result.referenceMonth,
          modality: result.modality,
        });
      }
      row.totalSold = result.totalSold;
      row.grossResult = result.grossResult;
      row.isExempt = result.isExempt;
      row.lossCarriedForward = result.lossCarriedForward;
      row.taxableGain = result.taxableGain;
      row.taxDue = result.taxDue;
      row.lossCarriedToNextMonth = result.lossCarriedToNextMonth;

      saved.push(await this.assessments.save(row));
    }

    await this.pruneStale(userId, results);

    return saved;
  }

  async getMonth(
    userId: string,
    year: number,
    month: number,
  ): Promise<TaxMonthlyAssessment[]> {
    await this.recalculate(userId);
    const referenceMonth = `${year}-${String(month).padStart(2, '0')}-01`;
    return this.assessments.find({
      where: { userId, assetClass: TaxAssetClass.ACOES, referenceMonth },
      order: { modality: 'ASC' },
    });
  }

  async getYear(userId: string, year: number): Promise<TaxMonthlyAssessment[]> {
    await this.recalculate(userId);
    return this.assessments
      .createQueryBuilder('a')
      .where('a.userId = :userId', { userId })
      .andWhere('a.assetClass = :assetClass', {
        assetClass: TaxAssetClass.ACOES,
      })
      .andWhere('EXTRACT(YEAR FROM a."referenceMonth") = :year', { year })
      .orderBy('a.referenceMonth', 'ASC')
      .addOrderBy('a.modality', 'ASC')
      .getMany();
  }

  private async pruneStale(
    userId: string,
    results: { referenceMonth: string; modality: string }[],
  ): Promise<void> {
    const validKeys = new Set(
      results.map((r) => `${r.referenceMonth}|${r.modality}`),
    );
    const existing = await this.assessments.find({
      where: { userId, assetClass: TaxAssetClass.ACOES },
    });
    const stale = existing.filter(
      (e) => !validKeys.has(`${e.referenceMonth}|${e.modality}`),
    );
    if (stale.length > 0) {
      await this.assessments.remove(stale);
    }
  }

  private async pruneAll(userId: string): Promise<void> {
    const existing = await this.assessments.find({
      where: { userId, assetClass: TaxAssetClass.ACOES },
    });
    if (existing.length > 0) {
      await this.assessments.remove(existing);
    }
  }
}
