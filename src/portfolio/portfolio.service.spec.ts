import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PortfolioService } from './portfolio.service';
import {
  Operation,
  OperationType,
} from '../operations/entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';

describe('PortfolioService', () => {
  let service: PortfolioService;
  let operationsRepo: { find: jest.Mock; createQueryBuilder: jest.Mock };
  let assetsRepo: { findOne: jest.Mock; find: jest.Mock };
  let custodiansRepo: { findOne: jest.Mock; find: jest.Mock };
  let queryBuilder: {
    select: jest.Mock;
    addSelect: jest.Mock;
    where: jest.Mock;
    groupBy: jest.Mock;
    addGroupBy: jest.Mock;
    getRawMany: jest.Mock;
  };

  const userId = 'user-1';
  const asset = {
    id: 'asset-1',
    userId,
    ticker: 'PETR4',
    class: AssetClass.ACAO,
  } as Asset;
  const custodian = { id: 'custodian-1', userId, name: 'XP' } as Custodian;

  const buyOp = (quantity: string, unitPrice: string): Operation =>
    ({
      id: 'op-1',
      userId,
      assetId: asset.id,
      custodianId: custodian.id,
      type: OperationType.BUY,
      operationDate: '2026-01-01',
      quantity: new Decimal(quantity),
      unitPrice: new Decimal(unitPrice),
      fees: null,
      splitRatioFrom: null,
      splitRatioTo: null,
      bonusQuantity: null,
      bonusCostValue: null,
      totalAmount: null,
      createdAt: new Date('2026-01-01'),
    }) as unknown as Operation;

  beforeEach(async () => {
    queryBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      addGroupBy: jest.fn().mockReturnThis(),
      getRawMany: jest
        .fn()
        .mockResolvedValue([{ assetId: asset.id, custodianId: custodian.id }]),
    };

    operationsRepo = {
      find: jest.fn().mockResolvedValue([buyOp('100', '10')]),
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };
    assetsRepo = {
      findOne: jest.fn().mockResolvedValue(asset),
      find: jest.fn().mockResolvedValue([asset]),
    };
    custodiansRepo = {
      findOne: jest.fn().mockResolvedValue(custodian),
      find: jest.fn().mockResolvedValue([custodian]),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PortfolioService,
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
      ],
    }).compile();

    service = moduleRef.get(PortfolioService);
  });

  it('calcula a posição de um par asset+custodian', async () => {
    const position = await service.getPosition(userId, asset.id, custodian.id);

    expect(position.quantity.toString()).toBe('100');
    expect(position.avgPrice.toFixed(2)).toBe('10.00');
    expect(position.asset).toBe(asset);
    expect(position.custodian).toBe(custodian);
  });

  it('lança NotFoundException quando o ativo não existe para o usuário', async () => {
    assetsRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.getPosition(userId, 'inexistente', custodian.id),
    ).rejects.toThrow(NotFoundException);
  });

  it('lista posições com quantidade > 0 por padrão', async () => {
    const positions = await service.listPositions(userId);

    expect(positions).toHaveLength(1);
    expect(positions[0].quantity.toString()).toBe('100');
  });

  it('exclui posições zeradas quando includeZero é falso', async () => {
    operationsRepo.find.mockResolvedValueOnce([]);

    const positions = await service.listPositions(userId, false);

    expect(positions).toHaveLength(0);
  });

  it('inclui posições zeradas quando includeZero é verdadeiro', async () => {
    operationsRepo.find.mockResolvedValueOnce([]);

    const positions = await service.listPositions(userId, true);

    expect(positions).toHaveLength(1);
    expect(positions[0].quantity.toString()).toBe('0');
  });

  /**
   * A regressão do Bloco 3f: uma corretora soft-deletada com operações
   * fazia `listPositions` responder 404 pela lista inteira, porque cada
   * par passava por `getPosition`, que exclui apagados e lança.
   */
  it('lista a posição de uma corretora soft-deletada em vez de estourar 404', async () => {
    const deletedCustodian = {
      ...custodian,
      deletedAt: new Date('2026-08-01'),
    } as Custodian;
    custodiansRepo.find.mockResolvedValue([deletedCustodian]);
    custodiansRepo.findOne.mockResolvedValue(null);

    const positions = await service.listPositions(userId);

    expect(positions).toHaveLength(1);
    expect(positions[0].custodian.deletedAt).not.toBeNull();
    expect(positions[0].quantity.toString()).toBe('100');
  });

  it('carrega ativo e corretora incluindo os apagados', async () => {
    await service.listPositions(userId);

    expect(assetsRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ withDeleted: true }),
    );
    expect(custodiansRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ withDeleted: true }),
    );
  });

  it('recusa posição órfã em vez de sumir com a linha', async () => {
    custodiansRepo.find.mockResolvedValue([]);

    await expect(service.listPositions(userId)).rejects.toThrow(/Posição órfã/);
  });

  it('não consulta cadastro nenhum quando não há operação', async () => {
    queryBuilder.getRawMany.mockResolvedValue([]);

    const positions = await service.listPositions(userId);

    expect(positions).toEqual([]);
    expect(assetsRepo.find).not.toHaveBeenCalled();
  });
});
