import { Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import type {
  DataSource,
  InsertEvent,
  ObjectLiteral,
  QueryRunner,
  SoftRemoveEvent,
  TransactionCommitEvent,
  TransactionRollbackEvent,
  UpdateEvent,
} from 'typeorm';
import { AuditSubscriber } from './audit.subscriber';
import { AuditAction } from './entities/audit-log.entity';

const OPERATION_FIELDS = [
  'id',
  'userId',
  'assetId',
  'custodianId',
  'type',
  'operationDate',
  'quantity',
  'unitPrice',
  'fees',
  'bonusQuantity',
  'totalAmount',
  'notes',
  'createdAt',
  'updatedAt',
  'deletedAt',
];

function operation(partial: Record<string, unknown> = {}) {
  return {
    id: 'op-1',
    userId: 'user-1',
    assetId: 'asset-1',
    custodianId: 'custodian-1',
    type: 'BUY',
    operationDate: '2026-08-10',
    quantity: new Decimal('100'),
    unitPrice: new Decimal('32.70'),
    fees: new Decimal('4.90'),
    bonusQuantity: null,
    totalAmount: null,
    notes: null,
    createdAt: new Date('2026-08-10T12:00:00.000Z'),
    updatedAt: new Date('2026-08-10T12:00:00.000Z'),
    deletedAt: null,
    ...partial,
  };
}

function metadata(targetName = 'Operation', fields = OPERATION_FIELDS) {
  return {
    targetName,
    columns: fields.map((propertyName) => ({ propertyName })),
  };
}

function runner(isTransactionActive = false): QueryRunner {
  return { isTransactionActive, data: {} } as unknown as QueryRunner;
}

function setup() {
  const insert = jest.fn().mockResolvedValue(undefined);
  const dataSource = {
    subscribers: [],
    getRepository: jest.fn().mockReturnValue({ insert }),
  } as unknown as DataSource;

  return { subscriber: new AuditSubscriber(dataSource), insert, dataSource };
}

/** Única linha gravada na chamada única de insert. */
function onlyRow(insert: jest.Mock) {
  expect(insert).toHaveBeenCalledTimes(1);
  const [rows] = insert.mock.calls[0] as [Record<string, unknown>[]];
  expect(rows).toHaveLength(1);
  return rows[0];
}

describe('AuditSubscriber', () => {
  let errorLog: jest.SpyInstance;

  beforeEach(() => {
    errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('registra o estado inicial na criação', async () => {
    const { subscriber, insert } = setup();

    await subscriber.afterInsert({
      metadata: metadata(),
      entity: operation(),
      queryRunner: runner(),
    } as unknown as InsertEvent<ObjectLiteral>);

    const row = onlyRow(insert);
    expect(row).toMatchObject({
      userId: 'user-1',
      entityName: 'Operation',
      entityId: 'op-1',
      action: AuditAction.CREATE,
    });
    expect(row.changes).toEqual({
      id: { before: null, after: 'op-1' },
      userId: { before: null, after: 'user-1' },
      assetId: { before: null, after: 'asset-1' },
      custodianId: { before: null, after: 'custodian-1' },
      type: { before: null, after: 'BUY' },
      operationDate: { before: null, after: '2026-08-10' },
      quantity: { before: null, after: '100' },
      unitPrice: { before: null, after: '32.7' },
      fees: { before: null, after: '4.9' },
    });
  });

  it('registra apenas os campos alterados na atualização', async () => {
    const { subscriber, insert } = setup();

    await subscriber.afterUpdate({
      metadata: metadata(),
      databaseEntity: operation(),
      entity: operation({
        unitPrice: new Decimal('33.10'),
        notes: 'Corrigido pelo extrato da corretora',
      }),
      queryRunner: runner(),
    } as unknown as UpdateEvent<ObjectLiteral>);

    const row = onlyRow(insert);
    expect(row.action).toBe(AuditAction.UPDATE);
    expect(row.changes).toEqual({
      unitPrice: { before: '32.7', after: '33.1' },
      notes: { before: null, after: 'Corrigido pelo extrato da corretora' },
    });
  });

  it('registra o estado final na exclusão', async () => {
    const { subscriber, insert } = setup();
    const removed = operation();

    await subscriber.afterSoftRemove({
      metadata: metadata(),
      databaseEntity: removed,
      entity: { ...removed, deletedAt: new Date() },
      queryRunner: runner(),
    } as unknown as SoftRemoveEvent<ObjectLiteral>);

    const row = onlyRow(insert);
    expect(row.action).toBe(AuditAction.DELETE);
    const changes = row.changes as Record<
      string,
      { before: unknown; after: unknown }
    >;
    expect(changes.quantity).toEqual({ before: '100', after: null });
    expect(changes.unitPrice).toEqual({ before: '32.7', after: null });
    expect(changes.type).toEqual({ before: 'BUY', after: null });
    // deletedAt não entra: é redundante com action = DELETE.
    expect(changes.deletedAt).toBeUndefined();
  });

  it('não derruba a operação principal quando a gravação do log falha', async () => {
    const { subscriber, insert } = setup();
    insert.mockRejectedValue(new Error('relation "audit_logs" does not exist'));

    await expect(
      subscriber.afterInsert({
        metadata: metadata(),
        entity: operation(),
        queryRunner: runner(),
      } as unknown as InsertEvent<ObjectLiteral>),
    ).resolves.toBeUndefined();

    expect(errorLog).toHaveBeenCalledTimes(1);
    const [message] = errorLog.mock.calls[0] as [string];
    expect(message).toContain('audit_logs');
  });

  it('não grava nada quando nenhum campo mudou de fato', async () => {
    const { subscriber, insert } = setup();
    const current = operation();

    await subscriber.afterUpdate({
      metadata: metadata(),
      databaseEntity: current,
      // Mesmos valores, objetos Decimal novos — é o que um save() sem
      // alteração real produz.
      entity: operation({
        quantity: new Decimal('100'),
        unitPrice: new Decimal('32.70'),
        updatedAt: new Date('2026-08-18T09:00:00.000Z'),
      }),
      queryRunner: runner(),
    } as unknown as UpdateEvent<ObjectLiteral>);

    expect(insert).not.toHaveBeenCalled();
  });

  it('ignora entity fora da allow-list', async () => {
    const { subscriber, insert } = setup();

    await subscriber.afterInsert({
      metadata: metadata('Asset', ['id', 'userId', 'ticker', 'name']),
      entity: { id: 'asset-1', userId: 'user-1', ticker: 'PETR4', name: 'PN' },
      queryRunner: runner(),
    } as unknown as InsertEvent<ObjectLiteral>);

    expect(insert).not.toHaveBeenCalled();
  });

  it('só grava depois do commit da transação de negócio', async () => {
    const { subscriber, insert } = setup();
    const queryRunner = runner(true);

    await subscriber.afterInsert({
      metadata: metadata(),
      entity: operation(),
      queryRunner,
    } as unknown as InsertEvent<ObjectLiteral>);

    // Enquanto a transação está aberta, nada é gravado: falha de auditoria
    // dentro dela abortaria o commit do negócio.
    expect(insert).not.toHaveBeenCalled();

    await subscriber.afterTransactionCommit({
      queryRunner,
    } as unknown as TransactionCommitEvent);

    expect(onlyRow(insert).action).toBe(AuditAction.CREATE);
  });

  it('descarta o log pendente se a transação de negócio for revertida', async () => {
    const { subscriber, insert } = setup();
    const queryRunner = runner(true);

    await subscriber.afterInsert({
      metadata: metadata(),
      entity: operation(),
      queryRunner,
    } as unknown as InsertEvent<ObjectLiteral>);

    subscriber.afterTransactionRollback({
      queryRunner,
    } as unknown as TransactionRollbackEvent);
    await subscriber.afterTransactionCommit({
      queryRunner,
    } as unknown as TransactionCommitEvent);

    expect(insert).not.toHaveBeenCalled();
  });
});
