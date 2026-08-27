import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { ProjectionService } from './projection.service';
import { PatrimonyService } from '../patrimony/patrimony.service';

const dec = (v: string) => new Decimal(v);

describe('ProjectionService', () => {
  let service: ProjectionService;
  let patrimonyService: { getCurrentTotal: jest.Mock };

  const userId = 1047;

  beforeEach(async () => {
    patrimonyService = {
      getCurrentTotal: jest.fn().mockResolvedValue({
        total: dec('10000.00'),
        basis: 'MARKET',
        composition: {
          pricedPositions: 0,
          positionsAtCost: 0,
          fixedIncome: 'MODEL',
          oldestPriceAsOf: null,
          answers: 'fixture',
          doesNotAnswer: 'fixture',
        },
        fixedIncomeCoverageWarning: null,
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProjectionService,
        { provide: PatrimonyService, useValue: patrimonyService },
      ],
    }).compile();

    service = moduleRef.get(ProjectionService);
  });

  describe('simulate (juros compostos)', () => {
    it('usa o patrimônio atual do PatrimonyService como base e projeta corretamente', async () => {
      const result = await service.simulate(userId, dec('0'), dec('0'), 12);

      expect(result.initialPatrimony).toBe('10000.00');
      expect(result.months).toBe(12);
      expect(result.series).toHaveLength(12);
      // sem aporte e taxa 0 -> patrimônio final == patrimônio inicial
      expect(result.finalTotalPatrimony).toBe('10000.00');
      expect(result.finalYieldAccumulated).toBe('0.00');
    });
  });
});
