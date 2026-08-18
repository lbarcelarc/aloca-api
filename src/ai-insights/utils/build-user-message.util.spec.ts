import { buildUserMessage } from './build-user-message.util';
import { AiInsightsData } from '../ai-insights.types';

describe('buildUserMessage', () => {
  it('embute o JSON dos dados calculados entre o prefixo e o sufixo da instrução', () => {
    const data: AiInsightsData = {
      totalPatrimony: '10000.00',
      compositionByClass: [
        { assetClass: 'ACAO', value: '10000.00', percentage: '100.00' },
      ],
      rebalance: { hasTargets: false, recommendations: [], alerts: [] },
      taxLastMonth: null,
    };

    const message = buildUserMessage(data);

    expect(message).toContain('Dados financeiros do usuário');
    expect(message).toContain('"totalPatrimony": "10000.00"');
    expect(message).toContain('resumo interpretativo');
  });

  it('não injeta nenhum campo além dos que vieram em AiInsightsData', () => {
    const data: AiInsightsData = {
      totalPatrimony: '5000.00',
      compositionByClass: [],
      rebalance: { hasTargets: false, recommendations: [], alerts: [] },
      taxLastMonth: null,
    };

    const message = buildUserMessage(data);
    const jsonStart = message.indexOf('{');
    const jsonEnd = message.lastIndexOf('}') + 1;
    const parsed = JSON.parse(
      message.slice(jsonStart, jsonEnd),
    ) as AiInsightsData;

    expect(parsed).toEqual(data);
  });
});
