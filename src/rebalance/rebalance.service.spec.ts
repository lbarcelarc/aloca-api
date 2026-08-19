import { ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import Decimal from 'decimal.js';
import { RebalanceService } from './rebalance.service';
import { AllocationTarget } from './entities/allocation-target.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import {
  PortfolioService,
  PortfolioPosition,
} from '../portfolio/portfolio.service';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { Custodian } from '../custodians/entities/custodian.entity';

const dec = (v: string) => new Decimal(v);

function asset(partial: Partial<Asset>): Asset {
  return {
    id: 'asset-1',
    userId: 'user-1',
    ticker: 'PETR4',
    name: 'Petrobras',
    class: AssetClass.ACAO,
    currency: 'BRL',
    ...partial,
  } as Asset;
}

function position(partial: Partial<PortfolioPosition>): PortfolioPosition {
  return {
    asset: asset({}),
    custodian: { id: 'custodian-1', name: 'XP' } as Custodian,
    quantity: dec('0'),
    avgPrice: dec('0'),
    totalCost: dec('0'),
    ...partial,
  };
}

function allocationTarget(
  partial: Partial<AllocationTarget> & { targetPercentage: Decimal },
): AllocationTarget {
  return {
    id: 'target-1',
    userId: 'user-1',
    assetId: null,
    assetClass: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  } as AllocationTarget;
}

describe('RebalanceService.simulate', () => {
  let service: RebalanceService;
  let targetsRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let assetsRepo: { find: jest.Mock; findOne: jest.Mock };
  let portfolioService: { listPositions: jest.Mock };
  let patrimonyService: { getFixedIncomeCurrentValue: jest.Mock };

  const userId = 'user-1';

  beforeEach(async () => {
    targetsRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: unknown) => data),
      save: jest.fn((data: unknown) => Promise.resolve(data)),
    };
    assetsRepo = { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() };
    portfolioService = { listPositions: jest.fn().mockResolvedValue([]) };
    patrimonyService = {
      getFixedIncomeCurrentValue: jest.fn().mockResolvedValue(new Decimal(0)),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RebalanceService,
        {
          provide: getRepositoryToken(AllocationTarget),
          useValue: targetsRepo,
        },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: PortfolioService, useValue: portfolioService },
        { provide: PatrimonyService, useValue: patrimonyService },
      ],
    }).compile();

    service = moduleRef.get(RebalanceService);
  });

  it('aporte que corrige um ativo abaixo da meta (meta por ativo específico)', async () => {
    const petr4 = asset({
      id: 'asset-petr4',
      ticker: 'PETR4',
      class: AssetClass.ACAO,
    });
    const vale3 = asset({
      id: 'asset-vale3',
      ticker: 'VALE3',
      class: AssetClass.ACAO,
    });
    targetsRepo.find.mockResolvedValue([
      allocationTarget({
        id: 't1',
        assetId: petr4.id,
        targetPercentage: dec('50.00'),
      }),
    ]);
    assetsRepo.find.mockResolvedValue([petr4]);
    portfolioService.listPositions.mockResolvedValue([
      position({ asset: petr4, totalCost: dec('1000.00') }),
      position({ asset: vale3, totalCost: dec('3000.00') }), // sem meta própria — só compõe o patrimônio
    ]);

    // patrimônio atual = 4000; aporte 1000 -> novo total 5000; alvo PETR4 (50%) = 2500; gap = 1500
    // meta soma 50% -> só metade do aporte (500) é alocável; PETR4 recebe o alocável inteiro
    const result = await service.simulate(userId, dec('1000.00'));

    const rec = result.recommendations.find((r) => r.assetId === petr4.id);
    expect(rec).toBeDefined();
    expect(rec!.gap).toBe('1500.00');
    expect(rec!.suggestedAmount).toBe('500.00');
    expect(rec!.assetTicker).toBe('PETR4');
    expect(result.alerts).toHaveLength(0);
  });

  it('aporte insuficiente para zerar todos os gaps: distribui proporcional ao tamanho do gap', async () => {
    const acao = asset({
      id: 'asset-acao',
      ticker: 'ITUB4',
      class: AssetClass.ACAO,
    });
    const cripto = asset({
      id: 'asset-cripto',
      ticker: 'BTC',
      class: AssetClass.CRIPTO,
    });
    targetsRepo.find.mockResolvedValue([
      allocationTarget({
        id: 't1',
        assetClass: AssetClass.ACAO,
        targetPercentage: dec('50.00'),
      }),
      allocationTarget({
        id: 't2',
        assetClass: AssetClass.CRIPTO,
        targetPercentage: dec('50.00'),
      }),
    ]);
    portfolioService.listPositions.mockResolvedValue([
      position({ asset: acao, totalCost: dec('2000.00') }),
      position({ asset: cripto, totalCost: dec('5000.00') }),
    ]);

    // patrimônio atual = 7000; aporte = 2000 (100% alocado) -> novo total = 9000
    // alvo ACAO = 4500 (gap 2500); alvo CRIPTO = 4500 (gap -500, sem alerta pois abaixo do threshold default)
    const result = await service.simulate(userId, dec('2000.00'));

    const acaoRec = result.recommendations.find(
      (r) => r.assetClass === AssetClass.ACAO,
    );
    expect(acaoRec).toBeDefined();
    // único bucket com gap positivo -> recebe o alocável inteiro (2000)
    expect(acaoRec!.suggestedAmount).toBe('2000.00');
    expect(
      result.recommendations.some((r) => r.assetClass === AssetClass.CRIPTO),
    ).toBe(false);
  });

  it('carteira já perfeitamente alocada: aporte distribuído proporcional a cada peso-alvo', async () => {
    const acao = asset({
      id: 'asset-acao',
      ticker: 'ITUB4',
      class: AssetClass.ACAO,
    });
    const cripto = asset({
      id: 'asset-cripto',
      ticker: 'BTC',
      class: AssetClass.CRIPTO,
    });
    targetsRepo.find.mockResolvedValue([
      allocationTarget({
        id: 't1',
        assetClass: AssetClass.ACAO,
        targetPercentage: dec('60.00'),
      }),
      allocationTarget({
        id: 't2',
        assetClass: AssetClass.CRIPTO,
        targetPercentage: dec('40.00'),
      }),
    ]);
    // patrimônio atual = 9000 (60/40 exatos); aporte 1000 -> novo total 10000; alvo 6000/4000 -> gap 0 em ambos
    portfolioService.listPositions.mockResolvedValue([
      position({ asset: acao, totalCost: dec('5400.00') }),
      position({ asset: cripto, totalCost: dec('3600.00') }),
    ]);

    const result = await service.simulate(userId, dec('1000.00'));

    const acaoRec = result.recommendations.find(
      (r) => r.assetClass === AssetClass.ACAO,
    );
    const criptoRec = result.recommendations.find(
      (r) => r.assetClass === AssetClass.CRIPTO,
    );
    expect(acaoRec!.suggestedAmount).toBe('600.00'); // 1000 * 60%
    expect(criptoRec!.suggestedAmount).toBe('400.00'); // 1000 * 40%
  });

  it('ativo 60% acima da meta gera alerta de concentração e não entra na lista de compras', async () => {
    const overAsset = asset({
      id: 'asset-over',
      ticker: 'MEGA4',
      class: AssetClass.ACAO,
    });
    targetsRepo.find.mockResolvedValue([
      allocationTarget({
        id: 't1',
        assetClass: AssetClass.ACAO,
        targetPercentage: dec('20.00'),
      }),
    ]);
    // patrimônio atual = 3200; sem aporte -> novo total = 3200; alvo 20% = 640; atual 3200 = 400% acima
    portfolioService.listPositions.mockResolvedValue([
      position({ asset: overAsset, totalCost: dec('3200.00') }),
    ]);

    const result = await service.simulate(userId, dec('0.00'), dec('50.00'));

    expect(result.recommendations).toHaveLength(0);
    expect(result.alerts).toHaveLength(1);
    expect(result.alerts[0].assetClass).toBe(AssetClass.ACAO);
  });

  it('meta de classe RENDA_FIXA com suggestedAmount > 0 retorna assetId=null e nota explicativa', async () => {
    const acao = asset({
      id: 'asset-acao',
      ticker: 'ITUB4',
      class: AssetClass.ACAO,
    });
    targetsRepo.find.mockResolvedValue([
      allocationTarget({
        id: 't1',
        assetClass: AssetClass.RENDA_FIXA,
        targetPercentage: dec('30.00'),
      }),
    ]);
    // posição grande e sem meta própria, só pra compor um patrimônio total alto —
    // garante um gap positivo pra renda fixa
    portfolioService.listPositions.mockResolvedValue([
      position({ asset: acao, totalCost: dec('20000.00') }),
    ]);
    patrimonyService.getFixedIncomeCurrentValue.mockResolvedValue(
      dec('1010.00'),
    );

    const result = await service.simulate(userId, dec('2000.00'));

    const renderFixaRec = result.recommendations.find(
      (r) => r.assetClass === AssetClass.RENDA_FIXA,
    );
    expect(renderFixaRec).toBeDefined();
    expect(renderFixaRec!.assetId).toBeNull();
    expect(renderFixaRec!.assetTicker).toBeNull();
    expect(Number(renderFixaRec!.suggestedAmount)).toBeGreaterThan(0);
    expect(renderFixaRec!.note).toContain('nova aplicação de renda fixa');
    expect(result.alerts).toHaveLength(0);
  });

  describe('create — duplicata de meta de alocação', () => {
    it('cria a meta quando ainda não existe uma para a classe', async () => {
      const result = await service.create(userId, {
        assetClass: AssetClass.ACAO,
        targetPercentage: '20.00',
      });

      expect(targetsRepo.save).toHaveBeenCalled();
      expect(result).toMatchObject({ assetClass: AssetClass.ACAO });
    });

    it('recusa com 409 a segunda meta para a mesma classe', async () => {
      targetsRepo.findOne.mockResolvedValue({ id: 'existente' });

      await expect(
        service.create(userId, {
          assetClass: AssetClass.ACAO,
          targetPercentage: '20.00',
        }),
      ).rejects.toThrow(ConflictException);
      expect(targetsRepo.save).not.toHaveBeenCalled();
    });

    it('recusa com 409 a segunda meta para o mesmo ativo', async () => {
      assetsRepo.findOne.mockResolvedValue({ id: 'asset-1', userId });
      targetsRepo.findOne.mockResolvedValue({ id: 'existente' });

      await expect(
        service.create(userId, {
          assetId: 'asset-1',
          targetPercentage: '20.00',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('a checagem de duplicata é por usuário e por alvo, não global', async () => {
      assetsRepo.findOne.mockResolvedValue({ id: 'asset-1', userId });

      await service.create(userId, {
        assetId: 'asset-1',
        targetPercentage: '10.00',
      });

      expect(targetsRepo.findOne).toHaveBeenCalledWith({
        where: { userId, assetId: 'asset-1' },
      });
    });
  });
});
