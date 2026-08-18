import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { TransactionsService } from './transactions.service';
import { Transaction, TransactionStatus } from './entities/transaction.entity';
import { Category, TransactionType } from './entities/category.entity';

describe('TransactionsService', () => {
  let service: TransactionsService;
  let transactionsRepo: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    find: jest.Mock;
    softRemove: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let categoriesRepo: { findOne: jest.Mock };

  const userId = 'user-1';
  const category: Category = {
    id: 'cat-1',
    userId,
    name: 'Mercado',
    type: TransactionType.EXPENSE,
    color: null,
    icon: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  } as Category;

  beforeEach(async () => {
    let idCounter = 0;
    transactionsRepo = {
      create: jest.fn(
        (data: Partial<Transaction>): Transaction => data as Transaction,
      ),
      save: jest.fn(
        (
          data: Transaction | Transaction[],
        ): Promise<Transaction | Transaction[]> => {
          if (Array.isArray(data)) return Promise.resolve(data);
          return Promise.resolve({
            ...data,
            id: data.id ?? `tx-${++idCounter}`,
          });
        },
      ),
      findOne: jest.fn(),
      find: jest.fn(),
      softRemove: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    categoriesRepo = { findOne: jest.fn().mockResolvedValue(category) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionsService,
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        { provide: getRepositoryToken(Category), useValue: categoriesRepo },
      ],
    }).compile();

    service = moduleRef.get(TransactionsService);
  });

  it('cria uma transação simples (sem parcelamento) com snapshot da categoria', async () => {
    const [tx] = await service.create(userId, {
      type: TransactionType.EXPENSE,
      description: 'Compra do mês',
      categoryId: category.id,
      amount: '150.00',
      competenceDate: '2026-08-17',
      dueDate: '2026-08-20',
    });

    expect(tx.categoryNameSnapshot).toBe('Mercado');
    expect(tx.competenceDate).toBe('2026-08-01');
    expect(tx.installmentNumber).toBe(1);
    expect(tx.installmentTotal).toBe(1);
    expect(tx.parentTransactionId).toBeNull();
    expect(tx.installmentPlanAmount).toBeNull();
    expect(tx.amount.toFixed(2)).toBe('150.00');
  });

  it('gera N parcelas vinculadas por parentTransactionId, uma por mês de competência', async () => {
    const rows = await service.create(userId, {
      type: TransactionType.EXPENSE,
      description: 'Notebook parcelado',
      categoryId: category.id,
      amount: '1000.00',
      competenceDate: '2026-08-05',
      dueDate: '2026-08-10',
      installmentTotal: 3,
    });

    expect(rows).toHaveLength(3);

    const [first, second, third] = rows;

    expect(first.parentTransactionId).toBeNull();
    expect(second.parentTransactionId).toBe(first.id);
    expect(third.parentTransactionId).toBe(first.id);

    expect(first.installmentNumber).toBe(1);
    expect(second.installmentNumber).toBe(2);
    expect(third.installmentNumber).toBe(3);

    expect(first.competenceDate).toBe('2026-08-01');
    expect(second.competenceDate).toBe('2026-09-01');
    expect(third.competenceDate).toBe('2026-10-01');

    expect(first.dueDate).toBe('2026-08-10');
    expect(second.dueDate).toBe('2026-09-10');
    expect(third.dueDate).toBe('2026-10-10');

    expect((first.installmentPlanAmount as Decimal).toFixed(2)).toBe('1000.00');
    expect(second.installmentPlanAmount).toBeNull();
    expect(third.installmentPlanAmount).toBeNull();

    const sum = rows.reduce((acc, r) => acc.plus(r.amount), new Decimal(0));
    expect(sum.toFixed(2)).toBe('1000.00');
  });

  it('rejeita quando o tipo da categoria não bate com o tipo da transação', async () => {
    categoriesRepo.findOne.mockResolvedValueOnce({
      ...category,
      type: TransactionType.INCOME,
    });

    await expect(
      service.create(userId, {
        type: TransactionType.EXPENSE,
        description: 'x',
        categoryId: category.id,
        amount: '10.00',
        competenceDate: '2026-08-01',
        dueDate: '2026-08-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejeita quando a categoria não existe para o usuário', async () => {
    categoriesRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.create(userId, {
        type: TransactionType.EXPENSE,
        description: 'x',
        categoryId: 'inexistente',
        amount: '10.00',
        competenceDate: '2026-08-01',
        dueDate: '2026-08-01',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('não permite editar uma transação já paga', async () => {
    transactionsRepo.findOne.mockResolvedValueOnce({
      id: 'tx-1',
      userId,
      status: TransactionStatus.PAID,
      type: TransactionType.EXPENSE,
    });

    await expect(
      service.update('tx-1', userId, { description: 'nova descrição' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('não permite excluir uma transação já paga', async () => {
    transactionsRepo.findOne.mockResolvedValueOnce({
      id: 'tx-1',
      userId,
      status: TransactionStatus.PAID,
    });

    await expect(service.remove('tx-1', userId)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('exclui a transação carregada, e não por critério (exclusão por critério não gera auditoria)', async () => {
    const tx = {
      id: 'tx-1',
      userId,
      status: TransactionStatus.PENDING,
    } as Transaction;
    transactionsRepo.findOne.mockResolvedValueOnce(tx);

    await service.remove('tx-1', userId);

    expect(transactionsRepo.softRemove).toHaveBeenCalledWith(tx);
  });
});
