import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { TaxService } from './tax.service';
import {
  TaxAssetClass,
  TaxModality,
  TaxMonthlyAssessment,
} from './entities/tax-monthly-assessment.entity';
import {
  FixedIncomeApplication,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';
import { calculateDarfDueDate } from './utils/darf-due-date.util';
import {
  AnnualClassTotals,
  AnnualTaxReport,
  FixedIncomeRedemptionLine,
  MonthlyTaxReport,
  StockModalitySummary,
} from './tax-report.types';

const ZERO = '0.00';

@Injectable()
export class TaxReportService {
  constructor(
    private readonly taxService: TaxService,
    @InjectRepository(FixedIncomeApplication)
    private readonly fixedIncomeApplications: Repository<FixedIncomeApplication>,
  ) {}

  async getMonthlyReport(
    userId: number,
    year: number,
    month: number,
  ): Promise<MonthlyTaxReport> {
    await this.taxService.recalculate(userId);
    return this.buildMonthlyReport(userId, year, month);
  }

  /**
   * Monta o relatório de um mês a partir do que já está apurado, SEM
   * recalcular. Quem chama garante que o recálculo já rodou.
   *
   * A separação existe por causa do anual: ver `getAnnualReport`.
   */
  private async buildMonthlyReport(
    userId: number,
    year: number,
    month: number,
  ): Promise<MonthlyTaxReport> {
    const referenceMonth = `${year}-${String(month).padStart(2, '0')}-01`;

    const assessments = await this.taxService.readMonth(userId, year, month);
    const swing = toModalitySummary(
      assessments.find(
        (a) =>
          a.assetClass === TaxAssetClass.ACOES &&
          a.modality === TaxModality.SWING,
      ),
    );
    const day = toModalitySummary(
      assessments.find(
        (a) =>
          a.assetClass === TaxAssetClass.ACOES &&
          a.modality === TaxModality.DAY,
      ),
    );
    const crypto = toModalitySummary(
      assessments.find((a) => a.assetClass === TaxAssetClass.CRYPTO),
    );

    const redemptions = await this.getRedemptionsInMonth(userId, year, month);

    const totalTaxDueViaDarf = sumDecimal(
      [swing, day, crypto].map((s) => s?.taxDue ?? ZERO),
    );
    const totalIrWithheldAtSource = sumDecimal(
      redemptions.map((r) => r.irWithheld),
    );
    const totalIofWithheld = sumDecimal(redemptions.map((r) => r.iofWithheld));

    return {
      year,
      month,
      referenceMonth,
      stocks: { swing, day },
      crypto,
      fixedIncome: { redemptions },
      totalTaxDueViaDarf,
      totalIrWithheldAtSource,
      totalIofWithheld,
      darfDueDate: calculateDarfDueDate(referenceMonth),
    };
  }

  /**
   * UM recálculo para o ano inteiro, e depois doze LEITURAS.
   *
   * Antes, os doze meses saíam de `Promise.all` de `getMonthlyReport`, e
   * cada um chamava `recalculate`. Duas consequências, ambas ruins:
   *
   * 1. **Corrida.** Doze recálculos simultâneos gravavam as MESMAS linhas
   *    de `tax_monthly_assessments`. Com a tabela fria, vários faziam o
   *    `findOne`, não achavam nada e tentavam INSERT ao mesmo tempo: o
   *    Postgres recusava com `23505` e a resposta virava **409 na
   *    primeira chamada do ano**. Da segunda em diante funcionava, porque
   *    a linha já existia — o que fazia o defeito parecer intermitente.
   * 2. **Custo.** Doze replays completos do ledger (48 consultas) para
   *    produzir doze vezes o mesmo resultado, num serviço em free tier.
   *
   * O recálculo é do USUÁRIO INTEIRO, não do mês: `recalculate` sempre
   * reapurou o ledger todo. Chamá-lo uma vez por mês nunca acrescentou
   * informação — só corrida e trabalho.
   *
   * A corrida também foi fechada na origem, no `upsert` do
   * `TaxService.syncAssessments`: aqui ela deixa de acontecer, lá ela
   * deixa de ser possível. As duas coisas, porque o front pode pedir o
   * dashboard e o Fiscal ao mesmo tempo — e aí a concorrência não passa
   * por este método.
   */
  async getAnnualReport(
    userId: number,
    year: number,
  ): Promise<AnnualTaxReport> {
    await this.taxService.recalculate(userId);

    const months = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        this.buildMonthlyReport(userId, year, i + 1),
      ),
    );

    const stocksSwing = aggregateClassTotals(months, (m) => m.stocks.swing);
    const stocksDay = aggregateClassTotals(months, (m) => m.stocks.day);
    const crypto = aggregateClassTotals(months, (m) => m.crypto);

    const allRedemptions = months.flatMap((m) => m.fixedIncome.redemptions);

    const totalTaxDueViaDarf = sumDecimal(
      months.map((m) => m.totalTaxDueViaDarf),
    );
    const totalIrWithheldAtSource = sumDecimal(
      months.map((m) => m.totalIrWithheldAtSource),
    );

    return {
      year,
      stocks: { swing: stocksSwing, day: stocksDay },
      crypto,
      fixedIncome: {
        redemptionCount: allRedemptions.length,
        totalPrincipalRedeemed: sumDecimal(
          allRedemptions.map((r) => r.principal),
        ),
        totalGrossYield: sumDecimal(allRedemptions.map((r) => r.grossYield)),
        totalIofWithheld: sumDecimal(allRedemptions.map((r) => r.iofWithheld)),
        totalIrWithheld: sumDecimal(allRedemptions.map((r) => r.irWithheld)),
        totalNetReceived: sumDecimal(
          allRedemptions.map((r) => r.netRedemptionValue),
        ),
      },
      totalTaxDueViaDarf,
      totalIrWithheldAtSource,
      months,
    };
  }

  private async getRedemptionsInMonth(
    userId: number,
    year: number,
    month: number,
  ): Promise<FixedIncomeRedemptionLine[]> {
    const firstDay = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const lastDayStr = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    const applications = await this.fixedIncomeApplications.find({
      where: {
        userId,
        status: FixedIncomeStatus.RESGATADA,
        redemptionDate: Between(firstDay, lastDayStr),
      },
      order: { redemptionDate: 'ASC' },
    });

    return applications.map((app) => ({
      applicationId: app.id,
      paperType: app.paperType,
      custodianId: app.custodianId,
      principal: app.principal.toFixed(2),
      applicationDate: app.applicationDate,
      redemptionDate: app.redemptionDate!,
      grossYield: app.grossRedemptionValue!.minus(app.principal).toFixed(2),
      iofWithheld: app.iofWithheld!.toFixed(2),
      irWithheld: app.irWithheld!.toFixed(2),
      netRedemptionValue: app.netRedemptionValue!.toFixed(2),
    }));
  }
}

function toModalitySummary(
  assessment: TaxMonthlyAssessment | undefined,
): StockModalitySummary | null {
  if (!assessment) return null;
  return {
    totalSold: assessment.totalSold.toFixed(2),
    grossResult: assessment.grossResult.toFixed(2),
    isExempt: assessment.isExempt,
    lossCarriedForward: assessment.lossCarriedForward.toFixed(2),
    taxableGain: assessment.taxableGain.toFixed(2),
    taxDue: assessment.taxDue.toFixed(2),
    lossCarriedToNextMonth: assessment.lossCarriedToNextMonth.toFixed(2),
  };
}

function aggregateClassTotals(
  months: MonthlyTaxReport[],
  selector: (m: MonthlyTaxReport) => StockModalitySummary | null,
): AnnualClassTotals {
  const totalSold = sumDecimal(
    months.map((m) => selector(m)?.totalSold ?? ZERO),
  );
  const totalGrossResult = sumDecimal(
    months.map((m) => selector(m)?.grossResult ?? ZERO),
  );
  const totalTaxDue = sumDecimal(
    months.map((m) => selector(m)?.taxDue ?? ZERO),
  );

  let lossCarriedRemainingEndOfYear = ZERO;
  for (let i = months.length - 1; i >= 0; i--) {
    const summary = selector(months[i]);
    if (summary) {
      lossCarriedRemainingEndOfYear = summary.lossCarriedToNextMonth;
      break;
    }
  }

  return {
    totalSold,
    totalGrossResult,
    totalTaxDue,
    lossCarriedRemainingEndOfYear,
  };
}

function sumDecimal(values: string[]): string {
  return values
    .reduce((acc, v) => acc.plus(new Decimal(v)), new Decimal(0))
    .toFixed(2);
}
