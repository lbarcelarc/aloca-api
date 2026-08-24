import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { AssetsService } from './assets.service';
import { Asset, AssetClass } from './entities/asset.entity';
import { Operation } from '../operations/entities/operation.entity';

describe('AssetsService', () => {
  let service: AssetsService;
  let assetsRepo: { findOne: jest.Mock; softRemove: jest.Mock };
  let operationsRepo: { count: jest.Mock };

  const userId = 'user-1';
  const asset = {
    id: 'asset-1',
    userId,
    ticker: 'PETR4',
    class: AssetClass.ACAO,
  } as Asset;

  beforeEach(async () => {
    assetsRepo = {
      findOne: jest.fn().mockResolvedValue(asset),
      softRemove: jest.fn().mockResolvedValue(asset),
    };
    operationsRepo = { count: jest.fn().mockResolvedValue(0) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AssetsService,
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
      ],
    }).compile();

    service = moduleRef.get(AssetsService);
  });

  describe('remove', () => {
    it('exclui ativo sem operação, pela entity carregada', async () => {
      await service.remove(asset.id, userId);

      expect(assetsRepo.softRemove).toHaveBeenCalledWith(asset);
    });

    it('recusa com 409 quando há operação, nomeando o ticker', async () => {
      operationsRepo.count.mockResolvedValue(4);

      await expect(service.remove(asset.id, userId)).rejects.toThrow(
        /"PETR4" tem 4 operação\(ões\)/,
      );
      expect(assetsRepo.softRemove).not.toHaveBeenCalled();
    });

    it('recusa com ConflictException, não com erro genérico', async () => {
      operationsRepo.count.mockResolvedValue(1);

      await expect(service.remove(asset.id, userId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('404 antes de qualquer contagem quando o ativo não existe', async () => {
      assetsRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(asset.id, userId)).rejects.toThrow(
        NotFoundException,
      );
      expect(operationsRepo.count).not.toHaveBeenCalled();
    });
  });
});
