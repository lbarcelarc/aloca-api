import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import Decimal from 'decimal.js';
import { PatrimonyService } from './patrimony.service';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  FixedIncomeApplication,
  FixedIncomeIndexType,
  FixedIncomePaperType,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';
import {
  PortfolioService,
  PortfolioPosition,
} from '../portfolio/portfolio.service';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { PositionWalletAssignment } from '../wallets/entities/position-wallet-assignment.entity';

const dec = (v: string) => new Decimal(v);

function asset(partial: Partial<Asset>): Asset {
  return {
    id: 'asset-1',
    userId: 'user-1',
    ticker: 'PETR4',
    class: AssetClass.ACAO,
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

describe('PatrimonyService', () => {
  let service: PatrimonyService;
  let fixedIncomeRepo: { find: jest.Mock };
  let portfolioService: { listPositions: jest.Mock };
  let assignmentsRepo: { find: jest.Mock };

  const userId = 'user-1';

  beforeEach(async () => {
    fixedIncomeRepo = { find: jest.fn().mockResolvedValue([]) };
    portfolioService = { listPositions: jest.fn().mockResolvedValue([]) };
    assignmentsRepo = { find: jest.fn().mockResolvedValue([]) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PatrimonyService,
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: fixedIncomeRepo,
        },
        { provide: PortfolioService, useValue: portfolioService },
        {
          provide: getRepositoryToken(PositionWalletAssignment),
          useValue: assignmentsRepo,
        },
      ],
    }).compile();

    service = moduleRef.get(PatrimonyService);
  });

  it('getCurrentTotal soma posições + renda fixa ativa', async () => {
    portfolioService.listPositions.mockResolvedValue([
      position({ totalCost: dec('1000.00') }),
      position({ totalCost: dec('2000.00') }),
    ]);
    fixedIncomeRepo.find.mockResolvedValue([
      {
        id: 'app-1',
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        contractedRate: dec('1.00'),
        principal: dec('500.00'),
        applicationDate: '2025-01-01',
        status: FixedIncomeStatus.ATIVA,
      } as FixedIncomeApplication,
    ]);

    const total = await service.getCurrentTotal(userId);

    // 1000 + 2000 + (500 + rendimento pequeno) > 3500
    expect(total.greaterThan(3500)).toBe(true);
  });

  it('getCurrentTotal com carteira vazia retorna zero', async () => {
    const total = await service.getCurrentTotal(userId);
    expect(total.toFixed(2)).toBe('0.00');
  });

  it('getCompositionByClass agrupa por classe e calcula percentuais', async () => {
    const acao = asset({ id: 'a1', class: AssetClass.ACAO });
    const cripto = asset({ id: 'a2', class: AssetClass.CRIPTO });
    portfolioService.listPositions.mockResolvedValue([
      position({ asset: acao, totalCost: dec('6000.00') }),
      position({ asset: cripto, totalCost: dec('4000.00') }),
    ]);

    const composition = await service.getCompositionByClass(userId);

    const acaoEntry = composition.find((c) => c.assetClass === AssetClass.ACAO);
    const criptoEntry = composition.find(
      (c) => c.assetClass === AssetClass.CRIPTO,
    );
    expect(acaoEntry!.value).toBe('6000.00');
    expect(acaoEntry!.percentage).toBe('60.00');
    expect(criptoEntry!.value).toBe('4000.00');
    expect(criptoEntry!.percentage).toBe('40.00');
  });

  it('getCompositionByClass inclui RENDA_FIXA quando há aplicações ativas', async () => {
    fixedIncomeRepo.find.mockResolvedValue([
      {
        id: 'app-1',
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        contractedRate: dec('1.00'),
        principal: dec('1000.00'),
        applicationDate: '2025-01-01',
        status: FixedIncomeStatus.ATIVA,
      } as FixedIncomeApplication,
    ]);

    const composition = await service.getCompositionByClass(userId);

    const rendaFixaEntry = composition.find(
      (c) => c.assetClass === AssetClass.RENDA_FIXA,
    );
    expect(rendaFixaEntry).toBeDefined();
    expect(rendaFixaEntry!.percentage).toBe('100.00');
  });

  describe('getTotalsByWallet', () => {
    const petr = asset({ id: 'petr', class: AssetClass.ACAO });
    const btc = asset({ id: 'btc', class: AssetClass.CRIPTO });

    function assignment(
      assetId: string,
      custodianId: string,
      walletId: string,
    ) {
      return { assetId, custodianId, walletId };
    }

    function application(walletId: string, principal: string) {
      return {
        id: `app-${walletId}`,
        walletId,
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        contractedRate: dec('1.00'),
        principal: dec(principal),
        applicationDate: '2025-01-01',
        status: FixedIncomeStatus.ATIVA,
      } as FixedIncomeApplication;
    }

    it('agrupa o custo das posições pela carteira de cada par', async () => {
      portfolioService.listPositions.mockResolvedValue([
        position({
          asset: petr,
          custodian: { id: 'cor-a' } as Custodian,
          totalCost: dec('3805.00'),
        }),
        position({
          asset: btc,
          custodian: { id: 'cor-a' } as Custodian,
          totalCost: dec('10000.00'),
        }),
      ]);
      assignmentsRepo.find.mockResolvedValue([
        assignment('petr', 'cor-a', 'w1'),
        assignment('btc', 'cor-a', 'w2'),
      ]);

      const totals = await service.getTotalsByWallet(userId);

      expect(totals.get('w1')!.toFixed(2)).toBe('3805.00');
      expect(totals.get('w2')!.toFixed(2)).toBe('10000.00');
    });

    it('o mesmo ativo em duas corretoras conta na carteira de cada posição', async () => {
      // Duas posições distintas do mesmo ativo, em carteiras diferentes: é o
      // invariante do par (ativo + custodiante) que torna isso possível.
      portfolioService.listPositions.mockResolvedValue([
        position({
          asset: petr,
          custodian: { id: 'cor-a' } as Custodian,
          totalCost: dec('3805.00'),
        }),
        position({
          asset: petr,
          custodian: { id: 'cor-b' } as Custodian,
          totalCost: dec('2000.00'),
        }),
      ]);
      assignmentsRepo.find.mockResolvedValue([
        assignment('petr', 'cor-a', 'w1'),
        assignment('petr', 'cor-b', 'w2'),
      ]);

      const totals = await service.getTotalsByWallet(userId);

      expect(totals.get('w1')!.toFixed(2)).toBe('3805.00');
      expect(totals.get('w2')!.toFixed(2)).toBe('2000.00');
    });

    it('soma renda fixa ativa na carteira da própria aplicação', async () => {
      fixedIncomeRepo.find.mockResolvedValue([application('w2', '1000.00')]);

      const totals = await service.getTotalsByWallet(userId);

      expect(totals.has('w1')).toBe(false);
      // Renda fixa entra a mercado-modelo: principal + rendimento até hoje.
      expect(totals.get('w2')!.greaterThan(1000)).toBe(true);
    });

    it('só considera aplicação ATIVA, como o resto do serviço', async () => {
      await service.getTotalsByWallet(userId);

      expect(fixedIncomeRepo.find).toHaveBeenCalledWith({
        where: { userId, status: FixedIncomeStatus.ATIVA },
      });
    });

    it('faz um passe único, não uma leitura por carteira', async () => {
      assignmentsRepo.find.mockResolvedValue([
        assignment('petr', 'cor-a', 'w1'),
        assignment('btc', 'cor-a', 'w2'),
      ]);

      await service.getTotalsByWallet(userId);

      // Sem walletId: as posições são levantadas uma vez e agrupadas aqui.
      expect(portfolioService.listPositions).toHaveBeenCalledTimes(1);
      expect(portfolioService.listPositions).toHaveBeenCalledWith(
        userId,
        false,
      );
      expect(assignmentsRepo.find).toHaveBeenCalledTimes(1);
      expect(fixedIncomeRepo.find).toHaveBeenCalledTimes(1);
    });

    it('ignora posição sem atribuição em vez de somá-la a uma carteira arbitrária', async () => {
      portfolioService.listPositions.mockResolvedValue([
        position({
          asset: petr,
          custodian: { id: 'cor-z' } as Custodian,
          totalCost: dec('999.00'),
        }),
      ]);
      assignmentsRepo.find.mockResolvedValue([]);

      const totals = await service.getTotalsByWallet(userId);

      expect(totals.size).toBe(0);
    });
  });

  it('getTotalByCustodian conta só as posições daquele custodiante', async () => {
    portfolioService.listPositions.mockResolvedValue([
      position({
        totalCost: dec('1000.00'),
        custodian: { id: 'custodian-1', name: 'XP' } as Custodian,
      }),
      position({
        totalCost: dec('4000.00'),
        custodian: { id: 'custodian-2', name: 'Rico' } as Custodian,
      }),
    ]);

    const total = await service.getTotalByCustodian(userId, 'custodian-1');

    expect(total.toFixed(2)).toBe('1000.00');
  });

  it('getTotalByCustodian soma a renda fixa ativa daquele custodiante', async () => {
    portfolioService.listPositions.mockResolvedValue([]);
    fixedIncomeRepo.find.mockResolvedValue([
      {
        id: 'app-1',
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        contractedRate: dec('1.00'),
        principal: dec('1000.00'),
        applicationDate: '2025-01-01',
        status: FixedIncomeStatus.ATIVA,
      } as FixedIncomeApplication,
    ]);

    const total = await service.getTotalByCustodian(userId, 'custodian-1');

    // Filtro por custodiante e status vai na query, não em memória.
    expect(fixedIncomeRepo.find).toHaveBeenCalledWith({
      where: {
        userId,
        custodianId: 'custodian-1',
        status: FixedIncomeStatus.ATIVA,
      },
    });
    expect(total.greaterThanOrEqualTo(dec('1000.00'))).toBe(true);
  });

  it('getTotalByCustodian devolve zero quando o custodiante não tem nada', async () => {
    const total = await service.getTotalByCustodian(userId, 'custodian-9');

    expect(total.toFixed(2)).toBe('0.00');
  });
});
