import { Inject, Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import Groq from 'groq-sdk';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { RebalanceService } from '../rebalance/rebalance.service';
import { TaxReportService } from '../tax/tax-report.service';
import { AI_INSIGHTS_SYSTEM_PROMPT } from './prompts/system-prompt';
import { buildUserMessage } from './utils/build-user-message.util';
import { getPreviousMonth } from './utils/previous-month.util';
import { AiInsightsData, AiInsightsSummaryResult } from './ai-insights.types';

export const GROQ_CLIENT = 'GROQ_CLIENT';

/**
 * Deprecação confirmada em 16/08/2026: llama-3.1-8b-instant e
 * llama-3.3-70b-versatile saíram de produção no Groq. Modelo atual
 * recomendado pra texto interpretativo curto (não é raciocínio pesado).
 */
const GROQ_MODEL = 'openai/gpt-oss-20b';

@Injectable()
export class AiInsightsService {
  private readonly logger = new Logger(AiInsightsService.name);

  constructor(
    @Inject(GROQ_CLIENT) private readonly groq: Groq,
    private readonly patrimonyService: PatrimonyService,
    private readonly rebalanceService: RebalanceService,
    private readonly taxReportService: TaxReportService,
  ) {}

  /**
   * `includeInsight` default false de propósito: a coleta numérica é barata
   * e serve ao dashboard, enquanto a geração de texto custa token e ~1s de
   * latência. Quem não pede, não paga — e a chave `insight` nem aparece na
   * resposta, para não confundir "não pedi" com "o LLM falhou" (null).
   */
  async getSummary(
    userId: string,
    includeInsight = false,
  ): Promise<AiInsightsSummaryResult> {
    const data = await this.collectData(userId);
    const generatedAt = new Date().toISOString();

    if (!includeInsight) {
      return { data, generatedAt };
    }

    return {
      data,
      insight: await this.tryGenerateInsight(data),
      generatedAt,
    };
  }

  private async collectData(userId: string): Promise<AiInsightsData> {
    const [totalPatrimony, compositionByClass, targets] = await Promise.all([
      this.patrimonyService.getCurrentTotal(userId),
      this.patrimonyService.getCompositionByClass(userId),
      this.rebalanceService.findAll(userId),
    ]);

    let rebalance: AiInsightsData['rebalance'] = {
      hasTargets: false,
      recommendations: [],
      alerts: [],
    };
    if (targets.length > 0) {
      const simulation = await this.rebalanceService.simulate(
        userId,
        new Decimal(0),
      );
      rebalance = {
        hasTargets: true,
        recommendations: simulation.recommendations.map((r) => ({
          assetClass: r.assetClass,
          assetTicker: r.assetTicker,
          suggestedAmount: r.suggestedAmount,
        })),
        alerts: simulation.alerts.map((a) => ({
          assetClass: a.assetClass,
          assetTicker: a.assetTicker,
          excessPercentage: a.excessPercentage,
        })),
      };
    }

    const taxLastMonth = await this.getTaxLastMonth(userId);

    return {
      totalPatrimony: totalPatrimony.toFixed(2),
      compositionByClass,
      rebalance,
      taxLastMonth,
    };
  }

  private async getTaxLastMonth(
    userId: string,
  ): Promise<AiInsightsData['taxLastMonth']> {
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
        `Falha ao coletar resumo fiscal do mês anterior para AI Insights: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /**
   * Se a chamada ao LLM falhar (rate limit, erro de rede, etc.), retorna
   * null em vez de propagar o erro — o endpoint sempre responde com os
   * dados numéricos brutos, com ou sem o texto interpretativo.
   */
  private async tryGenerateInsight(
    data: AiInsightsData,
  ): Promise<string | null> {
    try {
      const completion = await this.groq.chat.completions.create({
        model: GROQ_MODEL,
        temperature: 0.3,
        // gpt-oss é um modelo de raciocínio: parte do orçamento de tokens pode
        // ser consumida em "pensamento" interno antes do texto final, então o
        // limite precisa de folga bem acima do que 150 palavras exigiriam sozinhas
        max_tokens: 1024,
        messages: [
          { role: 'system', content: AI_INSIGHTS_SYSTEM_PROMPT },
          { role: 'user', content: buildUserMessage(data) },
        ],
      });
      const text = completion.choices[0]?.message?.content;
      return text?.trim() || null;
    } catch (error) {
      this.logger.warn(
        `Falha ao gerar insight via Groq: ${(error as Error).message}`,
      );
      return null;
    }
  }
}
