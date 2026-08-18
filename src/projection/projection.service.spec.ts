import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { ProjectionService } from './projection.service';
import { PatrimonyService } from '../patrimony/patrimony.service';

const dec = (v: string) => new Decimal(v);

describe('ProjectionService', () => {
  let service: ProjectionService;
  let patrimonyService: { getCurrentTotal: jest.Mock };

  const userId = 'user-1';

  beforeEach(async () => {
    patrimonyService = {
      getCurrentTotal: jest.fn().mockResolvedValue(dec('10000.00')),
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

  describe('simulateMonteCarlo', () => {
    it('com seed fixa, retorna EXATAMENTE os mesmos percentis em chamadas repetidas', async () => {
      const call = () =>
        service.simulateMonteCarlo(
          userId,
          dec('500.00'),
          dec('8.00'),
          dec('15.00'),
          12,
          300,
          42, // seed fixa
        );

      const result1 = await call();
      const result2 = await call();

      expect(result1.series).toEqual(result2.series);
      expect(result1.final).toEqual(result2.final);
    });

    it('expõe as premissas usadas na simulação, nunca escondidas', async () => {
      const result = await service.simulateMonteCarlo(
        userId,
        dec('500.00'),
        dec('8.00'),
        dec('15.00'),
        12,
        300,
        42,
      );

      expect(result.assumptions.distribution).toBe('log-normal');
      expect(result.assumptions.scenarios).toBe(300);
      expect(result.assumptions.seed).toBe(42);
      expect(result.expectedReturnRate).toBe('8.00');
      expect(result.volatility).toBe('15.00');
      expect(result.assumptions.note).toContain('inputs manuais');
    });

    it('usa DEFAULT_SCENARIOS quando scenarios não é informado', async () => {
      const result = await service.simulateMonteCarlo(
        userId,
        dec('0'),
        dec('8.00'),
        dec('15.00'),
        1,
        undefined,
        1,
      );

      expect(result.assumptions.scenarios).toBe(1000);
    });
  });
});
