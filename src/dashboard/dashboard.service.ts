import { Injectable, Logger } from '@nestjs/common';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { PatrimonySnapshotService } from '../patrimony/patrimony-snapshot.service';
import { TaxReportService } from '../tax/tax-report.service';
import { getPreviousMonth } from './utils/previous-month.util';
import { DashboardSummary, DashboardTaxSummary } from './dashboard.types';

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly patrimonyService: PatrimonyService,
    private readonly snapshotService: PatrimonySnapshotService,
    private readonly taxReportService: TaxReportService,
  ) {}

  /**
   * Fonte única da tela Início. Nasceu como o campo `data` de
   * `GET /ai-insights/summary` e foi extraída para cá antes da remoção
   * daquele módulo, justamente para que a remoção — já feita — não
   * derrubasse o dashboard.
   *
   * NÃO TEM alerta de concentração, e a ausência é deliberada. O bloco era
   * alimentado por `RebalanceService.simulate`, onde `excessPercentage` é
   * `percentualAtual − targetPercentage`: o alerta é definido EM RELAÇÃO A UM
   * `AllocationTarget`. Com o módulo de rebalanceamento removido não há
   * alvos, e não há o que calcular — o bloco morreria de qualquer forma,
   * então o endpoint nasceu sem ele em vez de nascer acoplado a um módulo
   * que já estava condenado.
   *
   * Existe uma versão do alerta que sobreviveria: uma regra SEM alvo
   * ("classe acima de X% do patrimônio"), calculável só com
   * `getCompositionByClass`, sem rebalance nenhum. Ela não foi implementada
   * de propósito: escolher o threshold é decisão de produto, e escolhê-lo no
   * escuro, de carona numa extração, seria fixar um número sem informação.
   * Fica para quando o uso com dado real disser qual é o número.
   */
  async getSummary(userId: number): Promise<DashboardSummary> {
    const [
      totalPatrimony,
      compositionByClass,
      fixedIncome,
      taxLastMonth,
      monthlyGain,
    ] = await Promise.all([
      this.patrimonyService.getCurrentTotal(userId),
      this.patrimonyService.getCompositionByClass(userId),
      this.patrimonyService.getFixedIncomeValuation(userId),
      this.getTaxLastMonth(userId),
      this.getMonthlyGain(userId),
    ]);

    return {
      totalPatrimony: totalPatrimony.total.toFixed(2),
      patrimonyBasis: totalPatrimony.basis,
      // A composição vem do MESMO cálculo que produziu o total: se ela
      // fosse montada aqui, poderia discordar do número que descreve.
      patrimonyComposition: totalPatrimony.composition,
      compositionByClass,
      taxLastMonth,
      // O aviso vem do MESMO cálculo que alimenta o total: se a renda fixa
      // indexada foi apurada só até onde a série alcança, a tela precisa
      // dizer isso ao lado do número, e não em documentação.
      fixedIncomeCoverageWarning: fixedIncome.coverageWarning,
      // O ganho vem PRONTO do serviço da série — o mesmo cálculo que alimenta
      // o gráfico, com as mesmas quatro recusas. Derivá-lo aqui criaria uma
      // segunda fonte de verdade para o mesmo número, e a regra deste módulo
      // é não calcular nada.
      monthlyGain,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Mesma política do resumo fiscal: falha vira `null` + warn, nunca exceção.
   *
   * O ganho é UM bloco da tela Início, e a série a mercado depende de
   * snapshots que podem não existir. Derrubar o dashboard inteiro porque a
   * decomposição do mês falhou seria trocar um defeito pequeno por um
   * grande — a mesma escolha que `getTaxLastMonth` e o
   * `fixedIncomeCoverageWarning` já fazem.
   */
  private async getMonthlyGain(userId: number) {
    try {
      return await this.snapshotService.getLatestMarketGain(userId);
    } catch (error) {
      this.logger.warn(
        `Falha ao coletar o ganho do mês para o dashboard: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /**
   * Falha na apuração vira `null` + warn, nunca exceção: o dashboard é a
   * primeira tela do app e não pode ficar em branco porque o relatório
   * fiscal do mês anterior explodiu. Os outros blocos seguem servíveis.
   */
  private async getTaxLastMonth(
    userId: number,
  ): Promise<DashboardTaxSummary | null> {
    try {
      const { year, month } = getPreviousMonth(new Date());
      const report = await this.taxReportService.getMonthlyReport(
        userId,
        year,
        month,
      );
      return {
        referenceMonth: report.referenceMonth,
        totalTaxDueViaDarf: report.totalTaxDueViaDarf,
        totalIrWithheldAtSource: report.totalIrWithheldAtSource,
        darfDueDate: report.darfDueDate,
      };
    } catch (error) {
      this.logger.warn(
        `Falha ao coletar resumo fiscal do mês anterior para o dashboard: ${(error as Error).message}`,
      );
      return null;
    }
  }
}
