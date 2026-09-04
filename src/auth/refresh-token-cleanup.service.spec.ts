import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RefreshTokenCleanupService } from './refresh-token-cleanup.service';
import { RefreshToken } from './entities/refresh-token.entity';

describe('RefreshTokenCleanupService', () => {
  let service: RefreshTokenCleanupService;
  let mockRepository: {
    createQueryBuilder: jest.Mock;
  };
  let mockQueryBuilder: {
    delete: jest.Mock;
    from: jest.Mock;
    where: jest.Mock;
    orWhere: jest.Mock;
    execute: jest.Mock;
  };

  beforeEach(async () => {
    mockQueryBuilder = {
      delete: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 5 }),
    };

    mockRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RefreshTokenCleanupService,
        {
          provide: getRepositoryToken(RefreshToken),
          useValue: mockRepository,
        },
      ],
    }).compile();

    service = module.get<RefreshTokenCleanupService>(
      RefreshTokenCleanupService,
    );
  });

  it('deve ser instanciado corretamente', () => {
    expect(service).toBeDefined();
  });

  describe('cleanupExpiredTokens', () => {
    it('deve invocar o query builder com as cláusulas WHERE corretas e retornar o total afetado', async () => {
      const affected = await service.cleanupExpiredTokens(7);

      expect(affected).toBe(5);
      expect(mockRepository.createQueryBuilder).toHaveBeenCalled();
      expect(mockQueryBuilder.delete).toHaveBeenCalled();
      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        '"expiresAt" < :cutoff',
        expect.any(Object),
      );
      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        '"revokedAt" IS NOT NULL AND "revokedAt" < :cutoff',
        expect.any(Object),
      );
      expect(mockQueryBuilder.execute).toHaveBeenCalled();
    });

    it('deve retornar 0 quando affected for undefined ou null', async () => {
      mockQueryBuilder.execute.mockResolvedValueOnce({ affected: null });

      const affected = await service.cleanupExpiredTokens(7);

      expect(affected).toBe(0);
    });
  });

  describe('onApplicationBootstrap', () => {
    it('deve chamar cleanupExpiredTokens sem propagar erro em caso de exceção', async () => {
      jest
        .spyOn(service, 'cleanupExpiredTokens')
        .mockRejectedValueOnce(new Error('DB error'));

      await expect(service.onApplicationBootstrap()).resolves.not.toThrow();
    });
  });

  describe('handleScheduledCleanup', () => {
    it('deve chamar cleanupExpiredTokens sem propagar erro em caso de falha', async () => {
      jest
        .spyOn(service, 'cleanupExpiredTokens')
        .mockRejectedValueOnce(new Error('Cron DB error'));

      await expect(service.handleScheduledCleanup()).resolves.not.toThrow();
    });
  });
});
