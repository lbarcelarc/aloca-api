import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { WalletsService } from './wallets.service';
import { Wallet } from './entities/wallet.entity';
import { PositionWalletAssignment } from './entities/position-wallet-assignment.entity';
import {
  FixedIncomeApplication,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';

function wallet(partial: Partial<Wallet> = {}): Wallet {
  return {
    id: 'wallet-1',
    userId: 'user-1',
    name: 'Reserva de emergência',
    isDefault: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...partial,
  } as Wallet;
}

describe('WalletsService', () => {
  let service: WalletsService;
  let walletsRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    softDelete: jest.Mock;
  };
  let assignmentsRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    count: jest.Mock;
  };
  let fixedIncomeRepo: { count: jest.Mock };

  const userId = 'user-1';

  beforeEach(async () => {
    walletsRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((d: Partial<Wallet>) => wallet(d)),
      save: jest.fn((w: Wallet) => Promise.resolve(w)),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    assignmentsRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn(
        (d: Partial<PositionWalletAssignment>) =>
          ({ id: 'assignment-1', ...d }) as PositionWalletAssignment,
      ),
      save: jest.fn((a: PositionWalletAssignment) => Promise.resolve(a)),
      count: jest.fn().mockResolvedValue(0),
    };
    fixedIncomeRepo = { count: jest.fn().mockResolvedValue(0) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        WalletsService,
        { provide: getRepositoryToken(Wallet), useValue: walletsRepo },
        {
          provide: getRepositoryToken(PositionWalletAssignment),
          useValue: assignmentsRepo,
        },
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: fixedIncomeRepo,
        },
      ],
    }).compile();

    service = moduleRef.get(WalletsService);
  });

  describe('remove', () => {
    it('falha com erro claro ao apagar carteira com posição atribuída', async () => {
      walletsRepo.findOne.mockResolvedValue(wallet({ name: 'Aposentadoria' }));
      assignmentsRepo.count.mockResolvedValue(3);

      const promise = service.remove(userId, 'wallet-1');

      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toThrow(/Aposentadoria/);
      await expect(promise).rejects.toThrow(/3 posição/);
      await expect(promise).rejects.toThrow(/[Tt]ransfira/);
      expect(walletsRepo.softDelete).not.toHaveBeenCalled();
    });

    it('falha ao apagar carteira com renda fixa ativa', async () => {
      walletsRepo.findOne.mockResolvedValue(wallet({}));
      fixedIncomeRepo.count.mockResolvedValue(2);

      await expect(service.remove(userId, 'wallet-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(walletsRepo.softDelete).not.toHaveBeenCalled();
    });

    it('só conta renda fixa ATIVA — aplicação resgatada não trava a remoção', async () => {
      walletsRepo.findOne.mockResolvedValue(wallet({}));

      await service.remove(userId, 'wallet-1');

      expect(fixedIncomeRepo.count).toHaveBeenCalledWith({
        where: {
          userId,
          walletId: 'wallet-1',
          status: FixedIncomeStatus.ATIVA,
        },
      });
      expect(walletsRepo.softDelete).toHaveBeenCalledWith({
        id: 'wallet-1',
        userId,
      });
    });

    it('nunca remove a carteira Principal', async () => {
      walletsRepo.findOne.mockResolvedValue(
        wallet({ isDefault: true, name: 'Principal' }),
      );

      await expect(service.remove(userId, 'wallet-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(walletsRepo.softDelete).not.toHaveBeenCalled();
    });

    it('remove carteira vazia', async () => {
      walletsRepo.findOne.mockResolvedValue(wallet({}));

      await service.remove(userId, 'wallet-1');

      expect(walletsRepo.softDelete).toHaveBeenCalledTimes(1);
    });
  });

  describe('ensureAssignment', () => {
    it('atribui à carteira Principal quando nenhuma é informada', async () => {
      walletsRepo.findOne.mockResolvedValue(
        wallet({ id: 'wallet-default', isDefault: true }),
      );

      const assignment = await service.ensureAssignment(userId, 'a1', 'c1');

      expect(assignment.walletId).toBe('wallet-default');
    });

    it('recusa lançar operação apontando para carteira diferente da do par', async () => {
      assignmentsRepo.findOne.mockResolvedValue({
        id: 'assignment-1',
        userId,
        assetId: 'a1',
        custodianId: 'c1',
        walletId: 'wallet-A',
      });
      walletsRepo.findOne.mockResolvedValue(
        wallet({ id: 'wallet-A', name: 'Reserva' }),
      );

      const promise = service.ensureAssignment(userId, 'a1', 'c1', 'wallet-B');

      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toThrow(/Reserva/);
      await expect(promise).rejects.toThrow(/transfer-position/);
      expect(assignmentsRepo.save).not.toHaveBeenCalled();
    });

    it('reaproveita a atribuição existente quando a carteira coincide', async () => {
      const existing = {
        id: 'assignment-1',
        userId,
        assetId: 'a1',
        custodianId: 'c1',
        walletId: 'wallet-A',
      } as PositionWalletAssignment;
      assignmentsRepo.findOne.mockResolvedValue(existing);

      const result = await service.ensureAssignment(
        userId,
        'a1',
        'c1',
        'wallet-A',
      );

      expect(result).toBe(existing);
      expect(assignmentsRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('transferPosition', () => {
    it('troca a carteira do par sem tocar em operations nem em valores', async () => {
      walletsRepo.findOne.mockResolvedValue(
        wallet({ id: 'wallet-B', name: 'Aposentadoria' }),
      );
      assignmentsRepo.findOne.mockResolvedValue({
        id: 'assignment-1',
        userId,
        assetId: 'a1',
        custodianId: 'c1',
        walletId: 'wallet-A',
      });

      const result = await service.transferPosition(userId, {
        assetId: 'a1',
        custodianId: 'c1',
        targetWalletId: 'wallet-B',
      });

      expect(result.walletId).toBe('wallet-B');
      // Uma única linha alterada — transferência é troca de rótulo.
      expect(assignmentsRepo.save).toHaveBeenCalledTimes(1);
      expect(assignmentsRepo.create).not.toHaveBeenCalled();
    });

    it('recusa transferir posição sem carteira atribuída', async () => {
      walletsRepo.findOne.mockResolvedValue(wallet({ id: 'wallet-B' }));
      assignmentsRepo.findOne.mockResolvedValue(null);

      await expect(
        service.transferPosition(userId, {
          assetId: 'a1',
          custodianId: 'c1',
          targetWalletId: 'wallet-B',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('recusa carteira de destino de outro usuário', async () => {
      walletsRepo.findOne.mockResolvedValue(null);

      await expect(
        service.transferPosition(userId, {
          assetId: 'a1',
          custodianId: 'c1',
          targetWalletId: 'wallet-de-outro',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('create', () => {
    it('recusa nome duplicado', async () => {
      walletsRepo.findOne.mockResolvedValue(wallet({}));

      await expect(
        service.create(userId, { name: 'Reserva de emergência' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('cria carteira comum sem isDefault', async () => {
      walletsRepo.findOne.mockResolvedValue(null);

      const created = await service.create(userId, { name: 'Viagem' });

      expect(created.isDefault).toBe(false);
      expect(created.userId).toBe(userId);
    });
  });

  it('createDefault marca isDefault', async () => {
    const created = await service.createDefault(userId);

    expect(created.isDefault).toBe(true);
    expect(created.name).toBe('Principal');
  });
});
