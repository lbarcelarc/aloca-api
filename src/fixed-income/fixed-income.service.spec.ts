import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { FixedIncomeService } from './fixed-income.service';
import {
  FixedIncomeApplication,
  FixedIncomeIndexType,
  FixedIncomePaperType,
  FixedIncomeStatus,
} from './entities/fixed-income-application.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { WalletsService } from '../wallets/wallets.service';

describe('FixedIncomeService', () => {
  let service: FixedIncomeService;
  let applicationsRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    softRemove: jest.Mock;
  };
  let custodiansRepo: { findOne: jest.Mock };

  const userId = 'user-1';
  const custodian = { id: 'custodian-1', userId, name: 'Banco X' } as Custodian;

  const activeApplication = {
    id: 'app-1',
    userId,
    custodianId: custodian.id,
    paperType: FixedIncomePaperType.CDB,
    indexType: FixedIncomeIndexType.PREFIXADO,
    contractedRate: new Decimal('12.00'),
    principal: new Decimal('10000.00'),
    applicationDate: '2026-01-01',
    status: FixedIncomeStatus.ATIVA,
    redemptionDate: null,
    grossRedemptionValue: null,
    iofWithheld: null,
    irWithheld: null,
    netRedemptionValue: null,
  } as unknown as FixedIncomeApplication;

  beforeEach(async () => {
    applicationsRepo = {
      create: jest.fn(
        (data: Partial<FixedIncomeApplication>) =>
          data as FixedIncomeApplication,
      ),
      save: jest.fn((data: FixedIncomeApplication) =>
        Promise.resolve({ ...data, id: data.id ?? 'app-new' }),
      ),
      find: jest.fn(),
      findOne: jest.fn(),
      softRemove: jest.fn(),
    };
    custodiansRepo = { findOne: jest.fn().mockResolvedValue(custodian) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        FixedIncomeService,
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: applicationsRepo,
        },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        {
          provide: WalletsService,
          useValue: {
            getDefault: jest.fn().mockResolvedValue({ id: 'wallet-default' }),
            findOne: jest.fn().mockResolvedValue({ id: 'wallet-1' }),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(FixedIncomeService);
  });

  it('cria uma aplicação com status ATIVA', async () => {
    const result = await service.create(userId, {
      custodianId: custodian.id,
      paperType: FixedIncomePaperType.CDB,
      indexType: FixedIncomeIndexType.PREFIXADO,
      contractedRate: '12.00',
      principal: '10000.00',
      applicationDate: '2026-01-01',
    });

    expect(result.status).toBe(FixedIncomeStatus.ATIVA);
    expect(result.principal.toFixed(2)).toBe('10000.00');
  });

  it('rejeita corretora inexistente para o usuário', async () => {
    custodiansRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.create(userId, {
        custodianId: 'inexistente',
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        contractedRate: '12.00',
        principal: '10000.00',
        applicationDate: '2026-01-01',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('simula o resgate sem persistir nada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce(activeApplication);

    const result = await service.simulateRedemption(
      activeApplication.id,
      userId,
      { redemptionDate: '2026-06-01' },
    );

    expect(result.grossValue.greaterThan(10000)).toBe(true);
    expect(applicationsRepo.save).not.toHaveBeenCalled();
  });

  it('recusa simular resgate de aplicação já resgatada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({
      ...activeApplication,
      status: FixedIncomeStatus.RESGATADA,
      redemptionDate: '2026-08-18',
    });

    await expect(
      service.simulateRedemption(activeApplication.id, userId, {
        redemptionDate: '2026-09-01',
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'Esta aplicação já foi resgatada em 2026-08-18 e está encerrada: ' +
          'não é possível simular resgate.',
      ),
    );
  });

  it('registra o resgate: muda status e grava os valores calculados', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({ ...activeApplication });

    const result = await service.redeem(activeApplication.id, userId, {
      redemptionDate: '2026-06-01',
    });

    expect(result.status).toBe(FixedIncomeStatus.RESGATADA);
    expect(result.redemptionDate).toBe('2026-06-01');
    expect(result.netRedemptionValue).not.toBeNull();
    expect(applicationsRepo.save).toHaveBeenCalled();
  });

  it('bloqueia resgatar uma aplicação já resgatada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({
      ...activeApplication,
      status: FixedIncomeStatus.RESGATADA,
    });

    await expect(
      service.redeem(activeApplication.id, userId, {
        redemptionDate: '2026-06-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejeita data de resgate anterior ou igual à data de aplicação', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({ ...activeApplication });

    await expect(
      service.redeem(activeApplication.id, userId, {
        redemptionDate: '2026-01-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('bloqueia exclusão de aplicação já resgatada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({
      ...activeApplication,
      status: FixedIncomeStatus.RESGATADA,
    });

    await expect(service.remove(activeApplication.id, userId)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('exclui a aplicação carregada, e não por critério (exclusão por critério não gera auditoria)', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce(activeApplication);

    await service.remove(activeApplication.id, userId);

    expect(applicationsRepo.softRemove).toHaveBeenCalledWith(activeApplication);
  });
});
