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
  async recalculate(userId: number): Promise<TaxMonthlyAssessment[]> {
    const [stocks, crypto] = await Promise.all([
      this.recalculateStocks(userId),
      this.recalculateCrypto(userId),
    ]);
    return [...stocks, ...crypto];
  }

  async getMonth(
    userId: number,
    year: number,
    month: number,
    assetClass?: TaxAssetClass,
  ): Promise<TaxMonthlyAssessment[]> {
    await this.recalculate(userId);
    return this.readMonth(userId, year, month, assetClass);
  }

  /**
   * Lê a apuração de um mês SEM recalcular.
   *
   * Existe para quem já recalculou — hoje, o relatório ANUAL. Ele monta
   * doze meses, e cada um chamando `recalculate` significava doze replays
   * completos do ledger (48 consultas) para produzir sempre o mesmo
   * resultado, além da corrida que isso criava. Ver
   * `TaxReportService.getAnnualReport`.
   *
   * NÃO é atalho para servir dado velho: quem chama é responsável por ter
   * recalculado antes, e as duas rotas que leem um mês isolado
   * (`getMonth`) continuam recalculando.
   */
  readMonth(
    userId: number,
    year: number,
    month: number,
    assetClass?: TaxAssetClass,
  ): Promise<TaxMonthlyAssessment[]> {
    const referenceMonth = `${year}-${String(month).padStart(2, '0')}-01`;
    return this.assessments.find({
      where: assetClass
        ? { userId, referenceMonth, assetClass }
        : { userId, referenceMonth },
      order: { assetClass: 'ASC', modality: 'ASC' },
    });
  }

  async getYear(
    userId: number,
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
    userId: number,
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
    userId: number,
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
    userId: number,
    assetClass: TaxAssetClass,
    results: AssessmentRow[],
  ): Promise<TaxMonthlyAssessment[]> {
    for (const result of results) {
      const values = {
        userId,
        assetClass,
        referenceMonth: result.referenceMonth,
        modality: result.modality,
        totalSold: result.totalSold,
        grossResult: result.grossResult,
        isExempt: result.isExempt,
        lossCarriedForward: result.lossCarriedForward,
        taxableGain: result.taxableGain,
        taxDue: result.taxDue,
        lossCarriedToNextMonth: result.lossCarriedToNextMonth,
      };

      // `upsert` (INSERT ... ON CONFLICT DO UPDATE), e não
      // findOne -> create -> save.
      //
      // O par ler-depois-gravar NÃO É ATÔMICO: duas execuções concorrentes
      // para o mesmo usuário faziam as duas o `findOne`, as duas não
      // achavam nada e as duas tentavam INSERT da mesma linha. O Postgres
      // recusava a segunda com `23505` e o `UniqueViolationFilter`
      // devolvia 409 — num GET, num relatório que não deveria falhar por
      // ser lido duas vezes ao mesmo tempo.
      //
      // Só acontecia com a tabela FRIA (com a linha já existente, as duas
      // caem no UPDATE), e por isso passou despercebido até o primeiro
      // acesso a um banco zerado. Com `ON CONFLICT`, a decisão de inserir
      // ou atualizar é do BANCO, dentro da mesma instrução: não há janela
      // entre ler e gravar para outra execução se meter.
      //
      // É INSERT, não escrita por critério — a convenção da casa sobre
      // `save(entity)`/`softRemove(entity)` fala de UPDATE e DELETE por
      // critério, que pulam validação e hooks de entidade. Aqui não há
      // hook, e a atomicidade vale mais que a simetria.
      await this.assessments.upsert(values, [
        'userId',
        'referenceMonth',
        'assetClass',
        'modality',
      ]);
    }

    const persisted = await this.assessments.find({
      where: { userId, assetClass },
    });

    const validKeys = new Set(
      results.map((r) => `${r.referenceMonth}|${r.modality}`),
    );
    const stale = persisted.filter(
      (e) => !validKeys.has(`${e.referenceMonth}|${e.modality}`),
    );
    if (stale.length > 0) {
      await this.assessments.remove(stale);
    }

    return persisted.filter((e) =>
      validKeys.has(`${e.referenceMonth}|${e.modality}`),
    );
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
