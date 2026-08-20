import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Operation } from '../operations/entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import {
  TaxAssetClass,
  TaxModality,
  TaxMonthlyAssessment,
} from './entities/tax-monthly-assessment.entity';
import { buildDayTradeSet } from './utils/day-trade.util';
import { extractSaleEvents } from './utils/sale-extraction.util';
import { computeMonthlyAssessments } from './utils/monthly-assessment.util';
import { extractCryptoSaleEvents } from './utils/crypto-sale-extraction.util';
import { computeCryptoMonthlyAssessments } from './utils/crypto-monthly-assessment.util';
import { MonthlyTaxResult } from './utils/monthly-tax-engine.util';

/** Ações e BDRs são a mesma classe fiscal. */
const STOCK_ASSET_CLASSES = [AssetClass.ACAO, AssetClass.BDR];

interface AssessmentRow extends MonthlyTaxResult {
  modality: TaxModality;
}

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
   * Recalcula a apuração de ações/BDR e de cripto do usuário a partir do
   * zero (replay completo do ledger de operations) e sincroniza a tabela de
   * apuração mensal. Chamado internamente por toda consulta, para nunca
   * servir dado dessincronizado do ledger.
   */
  async recalculate(userId: string): Promise<TaxMonthlyAssessment[]> {
    const [stocks, crypto] = await Promise.all([
      this.recalculateStocks(userId),
      this.recalculateCrypto(userId),
    ]);
    return [...stocks, ...crypto];
  }

  async getMonth(
    userId: string,
    year: number,
    month: number,
    assetClass?: TaxAssetClass,
  ): Promise<TaxMonthlyAssessment[]> {
    await this.recalculate(userId);
    const referenceMonth = `${year}-${String(month).padStart(2, '0')}-01`;
    return this.assessments.find({
      where: assetClass
        ? { userId, referenceMonth, assetClass }
        : { userId, referenceMonth },
      order: { assetClass: 'ASC', modality: 'ASC' },
    });
  }

  async getYear(
    userId: string,
    year: number,
    assetClass?: TaxAssetClass,
  ): Promise<TaxMonthlyAssessment[]> {
    await this.recalculate(userId);
    const qb = this.assessments
      .createQueryBuilder('a')
      .where('a.userId = :userId', { userId })
      .andWhere('EXTRACT(YEAR FROM a."referenceMonth") = :year', { year })
      .orderBy('a.referenceMonth', 'ASC')
      .addOrderBy('a.assetClass', 'ASC')
      .addOrderBy('a.modality', 'ASC');

    if (assetClass) {
      qb.andWhere('a.assetClass = :assetClass', { assetClass });
    }

    return qb.getMany();
  }

  private async recalculateStocks(
    userId: string,
  ): Promise<TaxMonthlyAssessment[]> {
    const stockAssets = await this.assets.find({
      where: { userId, class: In(STOCK_ASSET_CLASSES) },
    });
    if (stockAssets.length === 0) {
      return this.syncAssessments(userId, TaxAssetClass.ACOES, []);
    }

    const allOperations = await this.operations.find({
      where: { userId, assetId: In(stockAssets.map((a) => a.id)) },
    });
    const dayTradeSet = buildDayTradeSet(allOperations);

    const sales = groupByAssetCustodianPair(allOperations).flatMap((ops) =>
      extractSaleEvents(ops, dayTradeSet),
    );

    const results = computeMonthlyAssessments(sales);
    return this.syncAssessments(userId, TaxAssetClass.ACOES, results);
  }

  private async recalculateCrypto(
    userId: string,
  ): Promise<TaxMonthlyAssessment[]> {
    const cryptoAssets = await this.assets.find({
      where: { userId, class: AssetClass.CRIPTO },
    });
    if (cryptoAssets.length === 0) {
      return this.syncAssessments(userId, TaxAssetClass.CRYPTO, []);
    }

    const allOperations = await this.operations.find({
      where: { userId, assetId: In(cryptoAssets.map((a) => a.id)) },
    });

    const sales = groupByAssetCustodianPair(allOperations).flatMap((ops) =>
      extractCryptoSaleEvents(ops),
    );

    const results: AssessmentRow[] = computeCryptoMonthlyAssessments(sales).map(
      (r) => ({ ...r, modality: TaxModality.UNIFIED }),
    );

    return this.syncAssessments(userId, TaxAssetClass.CRYPTO, results);
  }

  /** Upsert dos meses ativos + remoção dos que deixaram de ter venda, por classe fiscal. */
  private async syncAssessments(
    userId: string,
    assetClass: TaxAssetClass,
    results: AssessmentRow[],
  ): Promise<TaxMonthlyAssessment[]> {
    const saved: TaxMonthlyAssessment[] = [];

    for (const result of results) {
      let row = await this.assessments.findOne({
        where: {
          userId,
          referenceMonth: result.referenceMonth,
          assetClass,
          modality: result.modality,
        },
      });
      if (!row) {
        row = this.assessments.create({
          userId,
          assetClass,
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

    const validKeys = new Set(
      results.map((r) => `${r.referenceMonth}|${r.modality}`),
    );
    const existing = await this.assessments.find({
      where: { userId, assetClass },
    });
    const stale = existing.filter(
      (e) => !validKeys.has(`${e.referenceMonth}|${e.modality}`),
    );
    if (stale.length > 0) {
      await this.assessments.remove(stale);
    }

    return saved;
  }
}

/**
 * DECISÃO DE DESENHO — o agrupamento é por (assetId, custodianId), e nada
 * mais entra nesta chave.
 *
 * Apuração de IR é fato perante a Receita. Qualquer rótulo que o usuário dê
 * ao próprio dinheiro, acrescentado aqui, repartiria a base de custo das
 * vendas por um critério que não existe para o Fisco, produzindo apuração
 * errada. Foi o que manteve as carteiras (Fase 6b, removidas no segundo grupo
 * do Bloco 1) fora daqui. Pela mesma razão, a isenção mensal (20k ações / 35k
 * cripto) é apurada sobre o total do usuário no mês.
 */
function groupByAssetCustodianPair(operations: Operation[]): Operation[][] {
  const byPair = new Map<string, Operation[]>();
  for (const op of operations) {
    const key = `${op.assetId}|${op.custodianId}`;
    if (!byPair.has(key)) byPair.set(key, []);
    byPair.get(key)!.push(op);
  }
  return [...byPair.values()];
}
