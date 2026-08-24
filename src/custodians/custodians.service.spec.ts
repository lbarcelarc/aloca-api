import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { CustodiansService } from './custodians.service';
import { Custodian } from './entities/custodian.entity';
import { Operation } from '../operations/entities/operation.entity';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';

describe('CustodiansService', () => {
  let service: CustodiansService;
  let custodiansRepo: { findOne: jest.Mock; softRemove: jest.Mock };
  let operationsRepo: { count: jest.Mock };
  let fixedIncomeRepo: { count: jest.Mock };

  const userId = 'user-1';
  const custodian = {
    id: 'custodian-1',
    userId,
    name: 'XP Investimentos',
  } as Custodian;

  beforeEach(async () => {
    custodiansRepo = {
      findOne: jest.fn().mockResolvedValue(custodian),
      softRemove: jest.fn().mockResolvedValue(custodian),
    };
    operationsRepo = { count: jest.fn().mockResolvedValue(0) };
    fixedIncomeRepo = { count: jest.fn().mockResolvedValue(0) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CustodiansService,
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: fixedIncomeRepo,
        },
      ],
    }).compile();

    service = moduleRef.get(CustodiansService);
  });

  describe('remove', () => {
    it('exclui corretora sem vínculo, pela entity carregada', async () => {
      await service.remove(custodian.id, userId);

      expect(custodiansRepo.softRemove).toHaveBeenCalledWith(custodian);
    });

    it('recusa com 409 quando há operação', async () => {
      operationsRepo.count.mockResolvedValue(3);

      await expect(service.remove(custodian.id, userId)).rejects.toThrow(
        ConflictException,
      );
      expect(custodiansRepo.softRemove).not.toHaveBeenCalled();
    });

    it('recusa com 409 quando há aplicação de renda fixa', async () => {
      fixedIncomeRepo.count.mockResolvedValue(1);

      await expect(service.remove(custodian.id, userId)).rejects.toThrow(
        ConflictException,
      );
      expect(custodiansRepo.softRemove).not.toHaveBeenCalled();
    });

    it('nomeia a corretora e conta os dois vínculos na mensagem', async () => {
      operationsRepo.count.mockResolvedValue(2);
      fixedIncomeRepo.count.mockResolvedValue(1);

      await expect(service.remove(custodian.id, userId)).rejects.toThrow(
        /"XP Investimentos" tem 2 operação\(ões\) e 1 aplicação\(ões\)/,
      );
    });

    it('404 antes de qualquer contagem quando a corretora não existe', async () => {
      custodiansRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(custodian.id, userId)).rejects.toThrow(
        NotFoundException,
      );
      expect(operationsRepo.count).not.toHaveBeenCalled();
    });
  });
});
