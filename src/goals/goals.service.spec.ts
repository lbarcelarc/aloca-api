import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { GoalsService } from './goals.service';
import { Goal, GoalSourceType, GoalStatus } from './entities/goal.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { AssetClass } from '../assets/entities/asset.entity';
import { Wallet } from '../wallets/entities/wallet.entity';
import { WalletsService } from '../wallets/wallets.service';

const dec = (v: string) => new Decimal(v);

const NOW = new Date('2026-08-18T12:00:00.000Z');

function goal(partial: Partial<Goal> = {}): Goal {
  return {
    id: 'goal-1',
    userId: 'user-1',
    name: 'Reserva de emergência',
    targetAmount: dec('60000.00'),
    targetDate: null,
    sourceType: GoalSourceType.CLASSE_ATIVO,
    sourceAssetClass: AssetClass.RENDA_FIXA,
    sourceCustodianId: null,
    sourceCustodian: null,
    sourceWalletId: null,
    sourceWallet: null,
    manualAmount: null,
    status: GoalStatus.EM_ANDAMENTO,
    achievedAt: null,
    achievedAmount: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...partial,
  } as Goal;
}

describe('GoalsService', () => {
  let service: GoalsService;
  let goalsRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let custodiansRepo: { findOne: jest.Mock };
  let walletsService: { findOne: jest.Mock };
  let patrimonyService: {
    getCurrentTotal: jest.Mock;
    getCompositionByClass: jest.Mock;
    getTotalByCustodian: jest.Mock;
    getTotalByWallet: jest.Mock;
  };

  const userId = 'user-1';

  /** Composição em que a classe da meta vale `value`. */
  const compositionWith = (value: string) => [
    { assetClass: AssetClass.RENDA_FIXA, value, percentage: '100.00' },
  ];

  beforeEach(async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick'] });

    goalsRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((data: Partial<Goal>) => goal(data)),
      save: jest.fn((entity: Goal) => Promise.resolve(entity)),
      remove: jest.fn((entity: Goal) => Promise.resolve(entity)),
    };
    custodiansRepo = { findOne: jest.fn() };
    walletsService = {
      findOne: jest.fn().mockResolvedValue({ id: 'wallet-1', name: 'Reserva' }),
    };
    patrimonyService = {
      getCurrentTotal: jest.fn(),
      getCompositionByClass: jest.fn(),
      getTotalByCustodian: jest.fn(),
      getTotalByWallet: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        GoalsService,
        { provide: getRepositoryToken(Goal), useValue: goalsRepo },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        { provide: PatrimonyService, useValue: patrimonyService },
        { provide: WalletsService, useValue: walletsService },
      ],
    }).compile();

    service = moduleRef.get(GoalsService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('progresso por cenário de prazo', () => {
    it('meta sem data-alvo não calcula aporte mensal necessário', async () => {
      goalsRepo.findOne.mockResolvedValue(goal({ targetDate: null }));
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('24500.00'),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.progress.requiredMonthlyContribution).toBeNull();
      expect(result.progress.monthsRemaining).toBeNull();
      expect(result.progress.currentAmount).toBe('24500.00');
      expect(result.progress.percentage).toBe('40.83');
      expect(result.status).toBe(GoalStatus.EM_ANDAMENTO);
    });

    it('meta com data-alvo no futuro divide o faltante pelos meses restantes', async () => {
      goalsRepo.findOne.mockResolvedValue(goal({ targetDate: '2027-12-31' }));
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('24500.00'),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.progress.monthsRemaining).toBe(16);
      expect(result.progress.requiredMonthlyContribution).toBe('2218.75');
      expect(result.progress.overdue).toBe(false);
    });

    it('meta com data-alvo vencida e não atingida fica overdue, sem virar ATINGIDA', async () => {
      goalsRepo.findOne.mockResolvedValue(goal({ targetDate: '2026-03-31' }));
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('45000.00'),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.progress.overdue).toBe(true);
      expect(result.progress.monthsRemaining).toBe(0);
      expect(result.progress.remainingAmount).toBe('15000.00');
      expect(result.progress.requiredMonthlyContribution).toBe('15000.00');
      expect(result.status).toBe(GoalStatus.EM_ANDAMENTO);
      expect(goalsRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('transição para ATINGIDA', () => {
    it('promove a meta e registra a data na leitura em que o alvo é alcançado', async () => {
      const stored = goal({ targetDate: '2027-12-31' });
      goalsRepo.findOne.mockResolvedValue(stored);
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('61000.00'),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.status).toBe(GoalStatus.ATINGIDA);
      expect(result.achievedAt).toEqual(NOW);
      expect(result.progress.percentage).toBe('100.00');
      expect(result.progress.remainingAmount).toBe('0.00');
      expect(result.progress.requiredMonthlyContribution).toBeNull();

      // O snapshot congelado é persistido, não só devolvido.
      expect(goalsRepo.save).toHaveBeenCalledTimes(1);
      const saved = (goalsRepo.save.mock.calls as Goal[][])[0][0];
      expect(saved.status).toBe(GoalStatus.ATINGIDA);
      expect(saved.achievedAt).toEqual(NOW);
      expect(saved.achievedAmount?.toFixed(2)).toBe('61000.00');
    });

    it('atinge exatamente no alvo (>=, não >)', async () => {
      goalsRepo.findOne.mockResolvedValue(goal({}));
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('60000.00'),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.status).toBe(GoalStatus.ATINGIDA);
    });

    it('meta atingida não "desatinge" quando o valor de referência cai depois', async () => {
      const achievedAt = new Date('2026-07-01T09:00:00.000Z');
      goalsRepo.findOne.mockResolvedValue(
        goal({
          targetDate: '2027-12-31',
          status: GoalStatus.ATINGIDA,
          achievedAt,
          achievedAmount: dec('61000.00'),
        }),
      );
      // Patrimônio despencou depois de atingida — e é irrelevante.
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('10000.00'),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.status).toBe(GoalStatus.ATINGIDA);
      expect(result.achievedAt).toEqual(achievedAt);
      expect(result.progress.currentAmount).toBe('61000.00');
      expect(result.progress.percentage).toBe('100.00');
      expect(result.progress.remainingAmount).toBe('0.00');
      expect(result.progress.overdue).toBe(false);

      // Nem consulta a fonte, nem regrava a meta.
      expect(patrimonyService.getCompositionByClass).not.toHaveBeenCalled();
      expect(goalsRepo.save).not.toHaveBeenCalled();
    });

    it('meta cancelada não é promovida a ATINGIDA mesmo com o alvo alcançado', async () => {
      goalsRepo.findOne.mockResolvedValue(
        goal({ status: GoalStatus.CANCELADA }),
      );
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('99000.00'),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.status).toBe(GoalStatus.CANCELADA);
      expect(goalsRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('fontes de valor acumulado', () => {
    it('lê o patrimônio total', async () => {
      goalsRepo.findOne.mockResolvedValue(
        goal({
          sourceType: GoalSourceType.PATRIMONIO_TOTAL,
          sourceAssetClass: null,
        }),
      );
      patrimonyService.getCurrentTotal.mockResolvedValue(dec('30000.00'));

      const result = await service.findOne(userId, 'goal-1');

      expect(result.progress.currentAmount).toBe('30000.00');
    });

    it('lê o patrimônio de um custodiante específico', async () => {
      goalsRepo.findOne.mockResolvedValue(
        goal({
          sourceType: GoalSourceType.CUSTODIANTE,
          sourceAssetClass: null,
          sourceCustodianId: 'custodian-1',
          sourceCustodian: { id: 'custodian-1', name: 'XP' } as Custodian,
        }),
      );
      patrimonyService.getTotalByCustodian.mockResolvedValue(dec('12000.00'));

      const result = await service.findOne(userId, 'goal-1');

      expect(patrimonyService.getTotalByCustodian).toHaveBeenCalledWith(
        userId,
        'custodian-1',
      );
      expect(result.progress.currentAmount).toBe('12000.00');
      expect(result.source.custodianName).toBe('XP');
    });

    it('classe de ativo sem posição alguma vale zero, não quebra', async () => {
      goalsRepo.findOne.mockResolvedValue(goal({}));
      patrimonyService.getCompositionByClass.mockResolvedValue([
        { assetClass: AssetClass.ACAO, value: '5000.00', percentage: '100.00' },
      ]);

      const result = await service.findOne(userId, 'goal-1');

      expect(result.progress.currentAmount).toBe('0.00');
      expect(result.progress.percentage).toBe('0.00');
    });

    it('meta CARTEIRA lê o saldo daquela carteira, e só dele', async () => {
      goalsRepo.findOne.mockResolvedValue(
        goal({
          sourceType: GoalSourceType.CARTEIRA,
          sourceAssetClass: null,
          sourceWalletId: 'wallet-A',
          sourceWallet: { id: 'wallet-A', name: 'Reserva' } as Wallet,
          targetAmount: dec('60000.00'),
        }),
      );
      patrimonyService.getTotalByWallet.mockResolvedValue(dec('24500.00'));

      const result = await service.findOne(userId, 'goal-1');

      expect(patrimonyService.getTotalByWallet).toHaveBeenCalledWith(
        userId,
        'wallet-A',
      );
      expect(result.progress.currentAmount).toBe('24500.00');
      expect(result.source.walletName).toBe('Reserva');

      // Não pergunta patrimônio total nem de outra fonte — é o que garante
      // que o dinheiro de outra carteira não entre nesta meta.
      expect(patrimonyService.getCurrentTotal).not.toHaveBeenCalled();
      expect(patrimonyService.getCompositionByClass).not.toHaveBeenCalled();
      expect(patrimonyService.getTotalByCustodian).not.toHaveBeenCalled();
    });

    it('duas metas em carteiras distintas não contam o mesmo dinheiro', async () => {
      goalsRepo.find.mockResolvedValue([
        goal({
          id: 'goal-A',
          sourceType: GoalSourceType.CARTEIRA,
          sourceAssetClass: null,
          sourceWalletId: 'wallet-A',
          targetAmount: dec('100000.00'),
        }),
        goal({
          id: 'goal-B',
          sourceType: GoalSourceType.CARTEIRA,
          sourceAssetClass: null,
          sourceWalletId: 'wallet-B',
          targetAmount: dec('100000.00'),
        }),
      ]);
      patrimonyService.getTotalByWallet.mockImplementation(
        (_userId: string, walletId: string) =>
          Promise.resolve(
            walletId === 'wallet-A' ? dec('30000.00') : dec('12000.00'),
          ),
      );

      const results = await service.findAll(userId);

      expect(results[0].progress.currentAmount).toBe('30000.00');
      expect(results[1].progress.currentAmount).toBe('12000.00');
      // Cada carteira é consultada uma vez: são fontes distintas, nunca o
      // mesmo saldo contado duas vezes (era o problema do PATRIMONIO_TOTAL).
      expect(patrimonyService.getTotalByWallet).toHaveBeenCalledTimes(2);
    });

    it('meta MANUAL usa o valor da própria linha', async () => {
      goalsRepo.findOne.mockResolvedValue(
        goal({
          sourceType: GoalSourceType.MANUAL,
          sourceAssetClass: null,
          manualAmount: dec('12000.00'),
        }),
      );

      const result = await service.findOne(userId, 'goal-1');

      expect(result.progress.currentAmount).toBe('12000.00');
      expect(patrimonyService.getCurrentTotal).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('consulta a fonte uma vez só quando várias metas compartilham a mesma', async () => {
      goalsRepo.find.mockResolvedValue([
        goal({ id: 'goal-1' }),
        goal({ id: 'goal-2', targetAmount: dec('100000.00') }),
      ]);
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('24500.00'),
      );

      const results = await service.findAll(userId);

      expect(results).toHaveLength(2);
      expect(patrimonyService.getCompositionByClass).toHaveBeenCalledTimes(1);
    });
  });

  describe('create', () => {
    it('exige sourceAssetClass quando sourceType = CLASSE_ATIVO', async () => {
      await expect(
        service.create(userId, {
          name: 'Meta',
          targetAmount: '1000.00',
          sourceType: GoalSourceType.CLASSE_ATIVO,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('recusa campo de fonte que não pertence ao sourceType', async () => {
      await expect(
        service.create(userId, {
          name: 'Meta',
          targetAmount: '1000.00',
          sourceType: GoalSourceType.PATRIMONIO_TOTAL,
          manualAmount: '500.00',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('recusa custodiante de outro usuário', async () => {
      custodiansRepo.findOne.mockResolvedValue(null);

      await expect(
        service.create(userId, {
          name: 'Meta',
          targetAmount: '1000.00',
          sourceType: GoalSourceType.CUSTODIANTE,
          sourceCustodianId: '63ad6111-e315-4edb-8b2a-93873fa44835',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('exige sourceWalletId quando sourceType = CARTEIRA', async () => {
      await expect(
        service.create(userId, {
          name: 'Meta',
          targetAmount: '1000.00',
          sourceType: GoalSourceType.CARTEIRA,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('recusa carteira de outro usuário como fonte', async () => {
      walletsService.findOne.mockRejectedValue(
        new NotFoundException('Carteira não encontrada'),
      );

      await expect(
        service.create(userId, {
          name: 'Meta',
          targetAmount: '1000.00',
          sourceType: GoalSourceType.CARTEIRA,
          sourceWalletId: '63ad6111-e315-4edb-8b2a-93873fa44835',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('recusa valor-alvo zerado', async () => {
      await expect(
        service.create(userId, {
          name: 'Meta',
          targetAmount: '0.00',
          sourceType: GoalSourceType.PATRIMONIO_TOTAL,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('update', () => {
    it('recusa manualAmount em meta que não é MANUAL', async () => {
      goalsRepo.findOne.mockResolvedValue(goal({}));

      await expect(
        service.update(userId, 'goal-1', { manualAmount: '100.00' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('remove o prazo quando targetDate vem null', async () => {
      goalsRepo.findOne.mockResolvedValue(goal({ targetDate: '2027-12-31' }));
      patrimonyService.getCompositionByClass.mockResolvedValue(
        compositionWith('100.00'),
      );

      const result = await service.update(userId, 'goal-1', {
        targetDate: null,
      });

      expect(result.targetDate).toBeNull();
      expect(result.progress.requiredMonthlyContribution).toBeNull();
    });
  });

  describe('cancel', () => {
    it('não cancela meta já atingida', async () => {
      goalsRepo.findOne.mockResolvedValue(
        goal({
          status: GoalStatus.ATINGIDA,
          achievedAt: NOW,
          achievedAmount: dec('60000.00'),
        }),
      );

      await expect(service.cancel(userId, 'goal-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  it('não devolve meta de outro usuário', async () => {
    goalsRepo.findOne.mockResolvedValue(null);

    await expect(service.findOne(userId, 'goal-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('exclui a meta carregada, e não por critério (exclusão por critério não gera auditoria)', async () => {
    const existing = goal({ id: 'goal-1' });
    goalsRepo.findOne.mockResolvedValue(existing);

    await service.remove(userId, 'goal-1');

    expect(goalsRepo.remove).toHaveBeenCalledWith(existing);
  });
});
