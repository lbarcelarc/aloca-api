import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import Decimal from 'decimal.js';
import { PortfolioService } from '../portfolio/portfolio.service';
import { WalletsService } from './wallets.service';
import { PositionWalletAssignment } from './entities/position-wallet-assignment.entity';
import {
  Operation,
  OperationType,
} from '../operations/entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';

const dec = (v: string) => new Decimal(v);

function op(partial: Partial<Operation>): Operation {
  return {
    id: 'op',
    userId: 'user-1',
    assetId: 'petr4',
    custodianId: 'xp',
    type: OperationType.BUY,
    operationDate: '2026-01-05',
    quantity: null,
    unitPrice: null,
    fees: null,
    splitRatioFrom: null,
    splitRatioTo: null,
    bonusQuantity: null,
    bonusCostValue: null,
    totalAmount: null,
    notes: null,
    createdAt: new Date('2026-01-05T10:00:00Z'),
    updatedAt: new Date('2026-01-05T10:00:00Z'),
    deletedAt: null,
    ...partial,
  } as Operation;
}

/**
 * O par (PETR4, XP) tem PM 15,00 e 170 cotas depois da venda; o par
 * (PETR4, Rico) tem PM 30,00. São posições distintas por custodiante — e é
 * assim independentemente de carteira.
 */
const XP_OPS = [
  op({
    id: 'op-1',
    quantity: dec('100'),
    unitPrice: dec('10'),
    createdAt: new Date('2026-01-05T10:00:00Z'),
  }),
  op({
    id: 'op-2',
    quantity: dec('100'),
    unitPrice: dec('20'),
    operationDate: '2026-02-05',
    createdAt: new Date('2026-02-05T10:00:00Z'),
  }),
  op({
    id: 'op-3',
    type: OperationType.SELL,
    quantity: dec('30'),
    unitPrice: dec('25'),
    operationDate: '2026-03-05',
    createdAt: new Date('2026-03-05T10:00:00Z'),
  }),
];

const RICO_OPS = [
  op({
    id: 'op-4',
    custodianId: 'rico',
    quantity: dec('50'),
    unitPrice: dec('30'),
  }),
];

function assignment(
  assetId: string,
  custodianId: string,
  walletId: string,
): PositionWalletAssignment {
  return {
    id: `${assetId}-${custodianId}`,
    userId: 'user-1',
    assetId,
    custodianId,
    walletId,
  } as PositionWalletAssignment;
}

describe('Isolamento entre carteira e cálculo de posição', () => {
  let portfolio: PortfolioService;
  let operationsRepo: { find: jest.Mock; createQueryBuilder: jest.Mock };
  let walletsService: { listAssignments: jest.Mock };

  const userId = 'user-1';

  beforeEach(async () => {
    operationsRepo = {
      find: jest.fn(({ where }: { where: { custodianId: string } }) =>
        Promise.resolve(where.custodianId === 'xp' ? XP_OPS : RICO_OPS),
      ),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([
          { assetId: 'petr4', custodianId: 'xp' },
          { assetId: 'petr4', custodianId: 'rico' },
        ]),
      })),
    };
    walletsService = { listAssignments: jest.fn().mockResolvedValue([]) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PortfolioService,
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        {
          provide: getRepositoryToken(Asset),
          useValue: {
            findOne: jest.fn().mockResolvedValue({
              id: 'petr4',
              class: AssetClass.ACAO,
            }),
          },
        },
        {
          provide: getRepositoryToken(Custodian),
          useValue: {
            findOne: jest
              .fn()
              .mockImplementation(({ where }: { where: { id: string } }) =>
                Promise.resolve({ id: where.id, name: where.id } as Custodian),
              ),
          },
        },
        { provide: WalletsService, useValue: walletsService },
      ],
    }).compile();

    portfolio = moduleRef.get(PortfolioService);
  });

  it('venda não fragmenta o preço médio, e a carteira não participa do cálculo', async () => {
    walletsService.listAssignments.mockResolvedValue([
      assignment('petr4', 'xp', 'wallet-A'),
    ]);

    const [xp] = await portfolio.listPositions(userId, false, 'wallet-A');

    expect(xp.quantity.toFixed(0)).toBe('170');
    expect(xp.avgPrice.toFixed(2)).toBe('15.00');

    // As operations do par foram lidas SEM qualquer filtro de carteira: o
    // cálculo de posição não conhece o eixo carteira.
    const chamadas = operationsRepo.find.mock.calls as Array<
      [{ where: Record<string, unknown> }]
    >;
    for (const [arg] of chamadas) {
      expect(Object.keys(arg.where).sort()).toEqual([
        'assetId',
        'custodianId',
        'userId',
      ]);
    }
  });

  it('filtrar por carteira seleciona posições inteiras, sem alterar preço médio', async () => {
    const todas = await portfolio.listPositions(userId, false);
    walletsService.listAssignments.mockResolvedValue([
      assignment('petr4', 'xp', 'wallet-A'),
    ]);
    const daCarteiraA = await portfolio.listPositions(
      userId,
      false,
      'wallet-A',
    );

    expect(todas).toHaveLength(2);
    expect(daCarteiraA).toHaveLength(1);
    expect(daCarteiraA[0].custodian.id).toBe('xp');

    // Mesmo preço médio e mesma quantidade com e sem o recorte de carteira.
    const xpSemFiltro = todas.find((p) => p.custodian.id === 'xp')!;
    expect(daCarteiraA[0].avgPrice.toFixed(2)).toBe(
      xpSemFiltro.avgPrice.toFixed(2),
    );
    expect(daCarteiraA[0].quantity.toFixed(0)).toBe(
      xpSemFiltro.quantity.toFixed(0),
    );
  });

  it('transferir a posição de carteira não altera quantidade nem preço médio', async () => {
    walletsService.listAssignments.mockResolvedValue([
      assignment('petr4', 'xp', 'wallet-A'),
    ]);
    const [antes] = await portfolio.listPositions(userId, false, 'wallet-A');

    // Transferência = a mesma posição passa a responder pela carteira B.
    walletsService.listAssignments.mockImplementation(
      (_userId: string, walletId?: string) =>
        Promise.resolve(
          walletId === 'wallet-B'
            ? [assignment('petr4', 'xp', 'wallet-B')]
            : [],
        ),
    );

    const naCarteiraAntiga = await portfolio.listPositions(
      userId,
      false,
      'wallet-A',
    );
    const [depois] = await portfolio.listPositions(userId, false, 'wallet-B');

    expect(naCarteiraAntiga).toHaveLength(0);
    expect(depois.quantity.toFixed(0)).toBe(antes.quantity.toFixed(0));
    expect(depois.avgPrice.toFixed(2)).toBe(antes.avgPrice.toFixed(2));
    expect(depois.totalCost.toFixed(2)).toBe(antes.totalCost.toFixed(2));
  });

  it('a mesma posição nunca aparece em duas carteiras', async () => {
    walletsService.listAssignments.mockImplementation(
      (_userId: string, walletId?: string) =>
        Promise.resolve(
          walletId === 'wallet-A'
            ? [assignment('petr4', 'xp', 'wallet-A')]
            : [assignment('petr4', 'rico', 'wallet-B')],
        ),
    );

    const carteiraA = await portfolio.listPositions(userId, false, 'wallet-A');
    const carteiraB = await portfolio.listPositions(userId, false, 'wallet-B');

    const chave = (p: { asset: Asset; custodian: Custodian }) =>
      `${p.asset.id}|${p.custodian.id}`;
    const intersecao = carteiraA
      .map(chave)
      .filter((k) => carteiraB.map(chave).includes(k));

    expect(intersecao).toEqual([]);
  });
});
