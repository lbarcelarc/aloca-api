import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { OperationsService } from './operations.service';
import { Operation, OperationType } from './entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { WalletsService } from '../wallets/wallets.service';

describe('OperationsService', () => {
  let service: OperationsService;
  let operationsRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    softRemove: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let assetsRepo: { findOne: jest.Mock };
  let custodiansRepo: { findOne: jest.Mock };

  const userId = 'user-1';
  const asset = {
    id: 'asset-1',
    userId,
    ticker: 'PETR4',
    name: 'Petrobras',
    class: AssetClass.ACAO,
    currency: 'BRL',
  } as Asset;
  const custodian = { id: 'custodian-1', userId, name: 'XP' } as Custodian;

  beforeEach(async () => {
    operationsRepo = {
      create: jest.fn(
        (data: Partial<Operation>): Operation => data as Operation,
      ),
      save: jest.fn((data: Operation): Promise<Operation> =>
        Promise.resolve({ ...data, id: data.id ?? 'op-new' }),
      ),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      softRemove: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    assetsRepo = { findOne: jest.fn().mockResolvedValue(asset) };
    custodiansRepo = { findOne: jest.fn().mockResolvedValue(custodian) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OperationsService,
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        {
          provide: WalletsService,
          useValue: {
            ensureAssignment: jest
              .fn()
              .mockResolvedValue({ walletId: 'wallet-default' }),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(OperationsService);
  });

  it('cria uma compra simples', async () => {
    const result = await service.create(userId, {
      type: OperationType.BUY,
      assetId: asset.id,
      custodianId: custodian.id,
      operationDate: '2026-01-01',
      quantity: '100',
      unitPrice: '10.00',
    });

    expect((result.quantity as Decimal).toString()).toBe('100');
    expect((result.unitPrice as Decimal).toFixed(2)).toBe('10.00');
  });

  it('bloqueia venda maior que a custódia disponível', async () => {
    operationsRepo.find.mockResolvedValueOnce([
      {
        id: 'op-1',
        userId,
        assetId: asset.id,
        custodianId: custodian.id,
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: new Decimal('60'),
        unitPrice: new Decimal('10'),
        fees: null,
        splitRatioFrom: null,
        splitRatioTo: null,
        bonusQuantity: null,
        bonusCostValue: null,
        totalAmount: null,
        createdAt: new Date('2026-01-01'),
      },
    ]);

    await expect(
      service.create(userId, {
        type: OperationType.SELL,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-02-01',
        quantity: '200',
        unitPrice: '15.00',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejeita ativo inexistente para o usuário', async () => {
    assetsRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.create(userId, {
        type: OperationType.BUY,
        assetId: 'inexistente',
        custodianId: custodian.id,
        operationDate: '2026-01-01',
        quantity: '10',
        unitPrice: '10',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejeita quantidade zero ou negativa', async () => {
    await expect(
      service.create(userId, {
        type: OperationType.BUY,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-01-01',
        quantity: '0',
        unitPrice: '10',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('registra desdobramento (SPLIT) sem quantity/unitPrice', async () => {
    const result = await service.create(userId, {
      type: OperationType.SPLIT,
      assetId: asset.id,
      custodianId: custodian.id,
      operationDate: '2026-01-01',
      splitRatioFrom: 1,
      splitRatioTo: 2,
    });

    expect(result.splitRatioFrom).toBe(1);
    expect(result.splitRatioTo).toBe(2);
    expect(result.quantity).toBeNull();
  });

  it('rejeita split com from igual a to', async () => {
    await expect(
      service.create(userId, {
        type: OperationType.SPLIT,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-01-01',
        splitRatioFrom: 2,
        splitRatioTo: 2,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('registra bonificação com custo default zero', async () => {
    const result = await service.create(userId, {
      type: OperationType.BONUS,
      assetId: asset.id,
      custodianId: custodian.id,
      operationDate: '2026-01-01',
      bonusQuantity: '10',
    });

    expect((result.bonusQuantity as Decimal).toString()).toBe('10');
    expect(result.bonusCostValue).toBeNull();
  });

  it('exclui a operação carregada, e não por critério (exclusão por critério não gera auditoria)', async () => {
    const operation = { id: 'op-1', userId } as Operation;
    operationsRepo.findOne.mockResolvedValueOnce(operation);

    await service.remove('op-1', userId);

    expect(operationsRepo.softRemove).toHaveBeenCalledWith(operation);
  });
});
