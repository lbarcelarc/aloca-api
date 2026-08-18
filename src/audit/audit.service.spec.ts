import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AuditService } from './audit.service';
import {
  AuditAction,
  AuditedEntity,
  AuditLog,
} from './entities/audit-log.entity';

function log(partial: Partial<AuditLog> = {}): AuditLog {
  return {
    id: 'log-1',
    userId: 'user-1',
    entityName: AuditedEntity.Operation,
    entityId: 'op-1',
    action: AuditAction.UPDATE,
    changes: { unitPrice: { before: '32.7', after: '33.1' } },
    createdAt: new Date('2026-08-18T14:32:10.412Z'),
    ...partial,
  } as AuditLog;
}

describe('AuditService', () => {
  let service: AuditService;
  let repo: { findAndCount: jest.Mock };

  beforeEach(async () => {
    repo = { findAndCount: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuditService,
        { provide: getRepositoryToken(AuditLog), useValue: repo },
      ],
    }).compile();

    service = moduleRef.get(AuditService);
  });

  it('devolve o histórico do registro, mais recente primeiro, paginado', async () => {
    repo.findAndCount.mockResolvedValue([[log()], 37]);

    const result = await service.findForRecord('user-1', {
      entityName: AuditedEntity.Operation,
      entityId: 'op-1',
      page: 2,
      limit: 10,
    });

    expect(repo.findAndCount).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        entityName: AuditedEntity.Operation,
        entityId: 'op-1',
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: 10,
      take: 10,
    });
    expect(result).toEqual({
      data: [
        {
          id: 'log-1',
          entityName: AuditedEntity.Operation,
          entityId: 'op-1',
          action: AuditAction.UPDATE,
          changes: { unitPrice: { before: '32.7', after: '33.1' } },
          createdAt: new Date('2026-08-18T14:32:10.412Z'),
        },
      ],
      total: 37,
      page: 2,
      limit: 10,
    });
  });

  it('usa page 1 e limit 20 por padrão', async () => {
    repo.findAndCount.mockResolvedValue([[], 0]);

    await service.findForRecord('user-1', {
      entityName: AuditedEntity.Goal,
      entityId: 'goal-1',
    });

    expect(repo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 }),
    );
  });

  it('não devolve auditoria de registro de outro usuário', async () => {
    // O registro existe e tem histórico, mas pertence a user-2. O userId do
    // token entra sempre no where, então a busca não alcança a linha.
    repo.findAndCount.mockImplementation(
      ({ where }: { where: { userId: string } }) =>
        where.userId === 'user-2'
          ? Promise.resolve([[log({ userId: 'user-2' })], 1])
          : Promise.resolve([[], 0]),
    );

    const result = await service.findForRecord('user-1', {
      entityName: AuditedEntity.Operation,
      entityId: 'op-do-user-2',
    });

    expect(repo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          entityName: AuditedEntity.Operation,
          entityId: 'op-do-user-2',
        },
      }),
    );
    expect(result.data).toEqual([]);
    expect(result.total).toBe(0);
  });
});
