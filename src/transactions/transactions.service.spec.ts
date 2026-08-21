import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import { TransactionsService } from './transactions.service';
import { Transaction, TransactionStatus } from './entities/transaction.entity';
import { Category, TransactionType } from './entities/category.entity';
import { Account, AccountType } from '../accounts/entities/account.entity';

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
  let accountsRepo: { findOne: jest.Mock };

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

  const account: Account = {
    id: 'acc-1',
    userId,
    name: 'Nubank',
    type: AccountType.CHECKING,
    initialBalance: new Decimal('1000.00'),
    initialDate: '2026-08-01',
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  } as Account;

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
    accountsRepo = { findOne: jest.fn().mockResolvedValue(account) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionsService,
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        { provide: getRepositoryToken(Category), useValue: categoriesRepo },
        { provide: getRepositoryToken(Account), useValue: accountsRepo },
      ],
    }).compile();

    service = moduleRef.get(TransactionsService);
  });

  it('cria uma transação simples (sem parcelamento) com snapshot da categoria', async () => {
    const [tx] = await service.create(userId, {
      type: TransactionType.EXPENSE,
      description: 'Compra do mês',
      categoryId: category.id,
      accountId: account.id,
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
      accountId: account.id,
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
        accountId: account.id,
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
        accountId: account.id,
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

  it('exclui a transação carregada, e não por critério (validação e hooks de entidade)', async () => {
    const tx = {
      id: 'tx-1',
      userId,
      status: TransactionStatus.PENDING,
    } as Transaction;
    transactionsRepo.findOne.mockResolvedValueOnce(tx);

    await service.remove('tx-1', userId);

    expect(transactionsRepo.softRemove).toHaveBeenCalledWith(tx);
  });
  describe('getSummary', () => {
    /** Query builder encadeável que devolve as linhas cruas do GROUP BY. */
    const mockRawRows = (
      rows: Array<{
        type: TransactionType;
        status: TransactionStatus;
        sum: string | null;
        count: string;
      }>,
    ) => {
      const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(rows),
      };
      transactionsRepo.createQueryBuilder.mockReturnValue(qb);
      return qb;
    };

    it('soma receitas e despesas por status e calcula o saldo', async () => {
      mockRawRows([
        {
          type: TransactionType.INCOME,
          status: TransactionStatus.PAID,
          sum: '3500.00',
          count: '5',
        },
        {
          type: TransactionType.INCOME,
          status: TransactionStatus.PENDING,
          sum: '1200.00',
          count: '2',
        },
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.PAID,
          sum: '2100.00',
          count: '7',
        },
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.PENDING,
          sum: '800.00',
          count: '3',
        },
      ]);

      const result = await service.getSummary(userId, '2026-08-15');

      expect(result.referenceMonth).toBe('2026-08-01');
      expect(result.income.paid.toFixed(2)).toBe('3500.00');
      expect(result.income.pending.toFixed(2)).toBe('1200.00');
      expect(result.income.total.toFixed(2)).toBe('4700.00');
      expect(result.income.count.paid).toBe(5);
      expect(result.expense.total.toFixed(2)).toBe('2900.00');
      expect(result.balance.paid.toFixed(2)).toBe('1400.00');
      expect(result.balance.pending.toFixed(2)).toBe('400.00');
      expect(result.balance.total.toFixed(2)).toBe('1800.00');
    });

    it('CANCELED aparece no payload mas nunca entra no total', async () => {
      mockRawRows([
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.PAID,
          sum: '100.00',
          count: '1',
        },
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.CANCELED,
          sum: '999.00',
          count: '4',
        },
      ]);

      const result = await service.getSummary(userId, '2026-08-01');

      expect(result.expense.canceled.toFixed(2)).toBe('999.00');
      expect(result.expense.count.canceled).toBe(4);
      expect(result.expense.total.toFixed(2)).toBe('100.00');
      expect(result.balance.total.toFixed(2)).toBe('-100.00');
    });

    it('mês sem movimento devolve zeros, nunca null', async () => {
      mockRawRows([]);

      const result = await service.getSummary(userId, '2026-08-01');

      expect(result.income.total.toFixed(2)).toBe('0.00');
      expect(result.expense.pending.toFixed(2)).toBe('0.00');
      expect(result.expense.count.pending).toBe(0);
      expect(result.balance.total.toFixed(2)).toBe('0.00');
    });

    it('sem month: não filtra por competência e referenceMonth é null', async () => {
      const qb = mockRawRows([]);

      const result = await service.getSummary(userId);

      expect(result.referenceMonth).toBeNull();
      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('normaliza qualquer dia do mês para o primeiro dia na consulta', async () => {
      const qb = mockRawRows([]);

      await service.getSummary(userId, '2026-08-27');

      expect(qb.andWhere).toHaveBeenCalledWith(
        't.competenceDate = :referenceMonth',
        { referenceMonth: '2026-08-01' },
      );
    });

    it('soma centavos sem erro de ponto flutuante', async () => {
      mockRawRows([
        {
          type: TransactionType.INCOME,
          status: TransactionStatus.PAID,
          sum: '0.10',
          count: '1',
        },
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.PAID,
          sum: '0.20',
          count: '1',
        },
      ]);

      const result = await service.getSummary(userId, '2026-08-01');

      // Em float, 0.10 - 0.20 daria -0.09999999999999998.
      expect(result.balance.paid.toFixed(2)).toBe('-0.10');
    });
  });

  describe('categoria arquivada não recebe lançamento novo', () => {
    const arquivada = {
      ...category,
      id: 'cat-arquivada',
      archivedAt: new Date('2026-08-01T00:00:00.000Z'),
    } as Category;

    it('recusa POST /transactions com categoria arquivada', async () => {
      categoriesRepo.findOne.mockResolvedValueOnce(arquivada);

      await expect(
        service.create(userId, {
          type: TransactionType.EXPENSE,
          categoryId: arquivada.id,
          accountId: account.id,
          amount: '100.00',
          description: 'Compra',
          competenceDate: '2026-08-01',
          dueDate: '2026-08-10',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('recusa trocar a categoria de uma transação para uma arquivada', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 'tx-1',
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: 'cat-1',
      });
      categoriesRepo.findOne.mockResolvedValueOnce(arquivada);

      await expect(
        service.update('tx-1', userId, { categoryId: arquivada.id }),
      ).rejects.toThrow(ConflictException);
    });

    it('transação existente segue editável em valor mesmo com a categoria arquivada', async () => {
      // Não mexe em categoryId: arquivar não congela o passado.
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 'tx-1',
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: arquivada.id,
        accountId: account.id,
        amount: new Decimal('100.00'),
      });

      const result = await service.update('tx-1', userId, {
        amount: '150.00',
      });

      expect(result.amount.toFixed(2)).toBe('150.00');
    });
  });
  describe('conta de caixa obrigatória no lançamento', () => {
    const arquivada = {
      ...account,
      id: 'acc-arquivada',
      name: 'Conta antiga',
      archivedAt: new Date('2026-08-01T00:00:00.000Z'),
    } as Account;

    it('grava o accountId em TODAS as parcelas da série', async () => {
      const rows = await service.create(userId, {
        type: TransactionType.EXPENSE,
        description: 'Notebook parcelado',
        categoryId: category.id,
        accountId: account.id,
        amount: '900.00',
        competenceDate: '2026-08-05',
        dueDate: '2026-08-10',
        installmentTotal: 3,
      });

      // O parcelamento é um compromisso único quebrado em competências,
      // não N decisões de pagamento independentes.
      expect(rows.map((r) => r.accountId)).toEqual([
        account.id,
        account.id,
        account.id,
      ]);
    });

    it('rejeita quando a conta não existe para o usuário', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.create(userId, {
          type: TransactionType.EXPENSE,
          description: 'x',
          categoryId: category.id,
          accountId: 'inexistente',
          amount: '10.00',
          competenceDate: '2026-08-01',
          dueDate: '2026-08-01',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('recusa lançamento novo em conta arquivada', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(arquivada);

      await expect(
        service.create(userId, {
          type: TransactionType.EXPENSE,
          description: 'Compra',
          categoryId: category.id,
          accountId: arquivada.id,
          amount: '100.00',
          competenceDate: '2026-08-01',
          dueDate: '2026-08-10',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('recusa mover um lançamento para conta arquivada', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 'tx-1',
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: category.id,
        accountId: account.id,
      });
      accountsRepo.findOne.mockResolvedValueOnce(arquivada);

      await expect(
        service.update('tx-1', userId, { accountId: arquivada.id }),
      ).rejects.toThrow(ConflictException);
    });

    it('move um lançamento PENDING para outra conta ativa', async () => {
      const outra = { ...account, id: 'acc-2', name: 'Itaú' };
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 'tx-1',
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: category.id,
        accountId: account.id,
      });
      accountsRepo.findOne.mockResolvedValueOnce(outra);

      const updated = await service.update('tx-1', userId, {
        accountId: outra.id,
      });

      expect(updated.accountId).toBe(outra.id);
    });

    it('lançamento existente em conta arquivada depois segue editável em valor', async () => {
      // Arquivar não congela o passado — mesma regra da categoria.
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 'tx-1',
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: category.id,
        accountId: arquivada.id,
        amount: new Decimal('100.00'),
      });

      const result = await service.update('tx-1', userId, { amount: '150.00' });

      expect(result.amount.toFixed(2)).toBe('150.00');
      // Não consultou conta nenhuma: só o accountId explícito no corpo
      // dispara a checagem de arquivamento.
      expect(accountsRepo.findOne).not.toHaveBeenCalled();
    });
  });
});
