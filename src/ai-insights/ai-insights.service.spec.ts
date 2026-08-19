import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { AiInsightsService, GROQ_CLIENT } from './ai-insights.service';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { RebalanceService } from '../rebalance/rebalance.service';
import { TaxReportService } from '../tax/tax-report.service';
import { AssetClass } from '../assets/entities/asset.entity';

const dec = (v: string) => new Decimal(v);

interface ChatCompletionCallArgs {
  messages: { role: string; content: string }[];
}

describe('AiInsightsService', () => {
  let service: AiInsightsService;
  let groqClient: { chat: { completions: { create: jest.Mock } } };
  let patrimonyService: {
    getCurrentTotal: jest.Mock;
    getCompositionByClass: jest.Mock;
  };
  let rebalanceService: { findAll: jest.Mock; simulate: jest.Mock };
  let taxReportService: { getMonthlyReport: jest.Mock };

  const userId = 'user-1';

  function getLastCallArgs(): ChatCompletionCallArgs {
    const calls = groqClient.chat.completions.create.mock.calls as [
      ChatCompletionCallArgs,
    ][];
    return calls[calls.length - 1][0];
  }

  beforeEach(async () => {
    groqClient = {
      chat: { completions: { create: jest.fn() } },
    };
    patrimonyService = {
      getCurrentTotal: jest.fn().mockResolvedValue(dec('10000.00')),
      getCompositionByClass: jest.fn().mockResolvedValue([
        {
          assetClass: AssetClass.ACAO,
          value: '10000.00',
          percentage: '100.00',
        },
      ]),
    };
    rebalanceService = {
      findAll: jest.fn().mockResolvedValue([]),
      simulate: jest.fn(),
    };
    taxReportService = {
      getMonthlyReport: jest.fn().mockResolvedValue({
        referenceMonth: '2026-07-01',
        totalTaxDueViaDarf: '0.00',
        totalIrWithheldAtSource: '0.00',
        darfDueDate: '2026-08-31',
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AiInsightsService,
        { provide: GROQ_CLIENT, useValue: groqClient },
        { provide: PatrimonyService, useValue: patrimonyService },
        { provide: RebalanceService, useValue: rebalanceService },
        { provide: TaxReportService, useValue: taxReportService },
      ],
    }).compile();

    service = moduleRef.get(AiInsightsService);
  });

  it('caminho de sucesso: coleta os dados e retorna o texto do LLM', async () => {
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [
        { message: { content: 'Seu patrimônio está concentrado em ações.' } },
      ],
    });

    const result = await service.getSummary(userId, true);

    expect(result.insight).toBe('Seu patrimônio está concentrado em ações.');
    expect(result.data.totalPatrimony).toBe('10000.00');
    expect(result.data.rebalance.hasTargets).toBe(false);
    expect(result.data.taxLastMonth?.referenceMonth).toBe('2026-07-01');
    expect(result.generatedAt).toBeDefined();
  });

  it('caminho de falha do LLM: retorna insight=null mas ainda entrega os dados brutos', async () => {
    groqClient.chat.completions.create.mockRejectedValue(
      new Error('rate limit exceeded'),
    );

    const result = await service.getSummary(userId, true);

    expect(result.insight).toBeNull();
    expect(result.data.totalPatrimony).toBe('10000.00');
    expect(result.data.compositionByClass).toHaveLength(1);
  });

  it('default (sem includeInsight): não chama o LLM e omite a chave insight', async () => {
    const result = await service.getSummary(userId);

    expect(groqClient.chat.completions.create).not.toHaveBeenCalled();
    // Ausente, não null: null é reservado para "pedi e o LLM falhou".
    expect('insight' in result).toBe(false);
    expect(result.data.totalPatrimony).toBe('10000.00');
    expect(result.generatedAt).toBeDefined();
  });

  it('includeInsight=true: chama o LLM e traz a chave insight', async () => {
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [{ message: { content: 'Texto interpretativo.' } }],
    });

    const result = await service.getSummary(userId, true);

    expect(groqClient.chat.completions.create).toHaveBeenCalledTimes(1);
    expect('insight' in result).toBe(true);
    expect(result.insight).toBe('Texto interpretativo.');
  });

  it('os dados numéricos são idênticos com e sem o texto', async () => {
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [{ message: { content: 'Texto.' } }],
    });

    const semTexto = await service.getSummary(userId);
    const comTexto = await service.getSummary(userId, true);

    expect(semTexto.data).toEqual(comTexto.data);
  });

  it('só chama RebalanceService.simulate quando o usuário tem metas cadastradas', async () => {
    rebalanceService.findAll.mockResolvedValue([]);
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    });

    await service.getSummary(userId);

    expect(rebalanceService.simulate).not.toHaveBeenCalled();
  });

  it('quando há metas, inclui recomendações e alertas do rebalance nos dados', async () => {
    rebalanceService.findAll.mockResolvedValue([{ id: 't1' }]);
    rebalanceService.simulate.mockResolvedValue({
      recommendations: [
        {
          assetClass: AssetClass.ACAO,
          assetTicker: 'PETR4',
          suggestedAmount: '500.00',
        },
      ],
      alerts: [
        {
          assetClass: AssetClass.CRIPTO,
          assetTicker: null,
          excessPercentage: '80.00',
        },
      ],
    });
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    });

    const result = await service.getSummary(userId);

    expect(rebalanceService.simulate).toHaveBeenCalledWith(
      userId,
      expect.any(Decimal),
    );
    expect(result.data.rebalance.hasTargets).toBe(true);
    expect(result.data.rebalance.recommendations).toHaveLength(1);
    expect(result.data.rebalance.alerts).toHaveLength(1);
  });

  it('envia ao LLM o system prompt com a regra 1.1 (proibição de calcular percentuais/diferenças)', async () => {
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    });

    await service.getSummary(userId, true);

    const callArgs = getLastCallArgs();
    const systemMessage = callArgs.messages.find((m) => m.role === 'system');
    expect(systemMessage!.content).toContain('1.1.');
    expect(systemMessage!.content).toContain('percentual, diferença, soma');
  });

  it('a mensagem de usuário enviada ao LLM contém só os dados calculados, sem instrução de cálculo extra', async () => {
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    });

    await service.getSummary(userId, true);

    const callArgs = getLastCallArgs();
    const userMessage = callArgs.messages.find((m) => m.role === 'user');
    expect(userMessage!.content).toContain('"totalPatrimony": "10000.00"');
  });

  it('se a coleta do resumo fiscal falhar, taxLastMonth vira null sem quebrar o endpoint', async () => {
    taxReportService.getMonthlyReport.mockRejectedValue(
      new Error('db indisponível'),
    );
    groqClient.chat.completions.create.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    });

    const result = await service.getSummary(userId, true);

    expect(result.data.taxLastMonth).toBeNull();
    expect(result.insight).toBe('ok');
  });
});
