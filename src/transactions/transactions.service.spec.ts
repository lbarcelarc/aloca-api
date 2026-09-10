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
import { TransactionKind } from './entities/transaction.entity';
import { Account, AccountType } from '../accounts/entities/account.entity';
import { RecurrenceRule } from '../recurrences/entities/recurrence-rule.entity';
import { RecurrencesService } from '../recurrences/recurrences.service';
/**
 * `topUp` é no-op no unitário: ele grava, e o que ele grava é assunto do
 * spec da recorrência. O que ESTE spec precisa provar é que a leitura o
 * CHAMA com o mês pedido — por isso o mock é um jest.fn observável, não
 * um objeto vazio.
 */
function recurrencesFake() {
  return {
    topUp: jest.fn().mockResolvedValue(0),
    updateFromOccurrence: jest.fn(),
  };
}

import { inMemoryRepository } from '../common/testing/in-memory-repository.fake';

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
  let categoriesRepo: { findOne: jest.Mock; find: jest.Mock };
  let accountsRepo: { findOne: jest.Mock };
  let rulesRepo: { find: jest.Mock };
  let recurrences: ReturnType<typeof recurrencesFake>;

  const userId = 1047;
  const category: Category = {
    id: 1025,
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
    id: 1005,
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
    categoriesRepo = {
      findOne: jest.fn().mockResolvedValue(category),
      find: jest.fn().mockResolvedValue([]),
    };
    accountsRepo = { findOne: jest.fn().mockResolvedValue(account) };
    rulesRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    recurrences = recurrencesFake();

    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionsService,
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        { provide: getRepositoryToken(Category), useValue: categoriesRepo },
        { provide: getRepositoryToken(Account), useValue: accountsRepo },
        { provide: RecurrencesService, useValue: recurrences },
        { provide: getRepositoryToken(RecurrenceRule), useValue: rulesRepo },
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

  it('rejeita quando a categoria não existe (mock devolve null — é o ramo, não o filtro)', async () => {
    categoriesRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.create(userId, {
        type: TransactionType.EXPENSE,
        description: 'x',
        categoryId: 1035,
        accountId: account.id,
        amount: '10.00',
        competenceDate: '2026-08-01',
        dueDate: '2026-08-01',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('não permite editar uma transação já paga', async () => {
    transactionsRepo.findOne.mockResolvedValueOnce({
      id: 1045,
      userId,
      status: TransactionStatus.PAID,
      type: TransactionType.EXPENSE,
    });

    await expect(
      service.update(1045, userId, { description: 'nova descrição' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('não permite excluir uma transação já paga', async () => {
    transactionsRepo.findOne.mockResolvedValueOnce({
      id: 1045,
      userId,
      status: TransactionStatus.PAID,
    });

    await expect(service.remove(1045, userId)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('exclui a transação carregada, e não por critério (validação e hooks de entidade)', async () => {
    const tx = {
      id: 1045,
      userId,
      status: TransactionStatus.PENDING,
    } as Transaction;
    transactionsRepo.findOne.mockResolvedValueOnce(tx);

    await service.remove(1045, userId);

    expect(transactionsRepo.softRemove).toHaveBeenCalledWith(tx);
  });
  describe('getSummary', () => {
    /** Query builder encadeável que devolve as linhas cruas do GROUP BY. */
    const mockRawRows = (
      rows: Array<{
        type: TransactionType | TransactionKind;
        status: TransactionStatus;
        sum: string | null;
        count: string;
        sumIn?: string | null;
        countIn?: string;
        sumOut?: string | null;
        countOut?: string;
      }>,
      categoryRows: Array<{
        categoryId: number | null;
        orphanName: string | null;
        fallbackName: string | null;
        pending: string;
        paid: string;
        canceled: string;
        pendingCount: string;
        paidCount: string;
        canceledCount: string;
      }> = [],
    ) => {
      // getSummary faz DUAS agregações: a de tipo/status e a de categoria.
      // Devolver as mesmas linhas nas duas faria a segunda ler campo que
      // não existe; o mock separa os dois query builders.
      const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(rows),
      };
      const categoryQb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(categoryRows),
      };
      transactionsRepo.createQueryBuilder
        .mockReturnValueOnce(qb)
        .mockReturnValueOnce(categoryQb);
      return { qb, categoryQb };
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

      const result = await service.getSummary(userId, { month: '2026-08-15' });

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

    it('transferência não entra em receita, despesa nem saldo', async () => {
      mockRawRows([
        {
          type: TransactionType.INCOME,
          status: TransactionStatus.PAID,
          sum: '3500.00',
          count: '5',
        },
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.PAID,
          sum: '2100.00',
          count: '7',
        },
        {
          type: TransactionKind.TRANSFER,
          status: TransactionStatus.PAID,
          sum: '900.00',
          count: '2',
        },
      ]);

      const result = await service.getSummary(userId, { month: '2026-08-01' });

      // Transferência infla receita e despesa quando é lançada como par
      // de receita/despesa — era exatamente o problema que o tipo próprio
      // veio resolver. Aqui ela sai num bloco à parte, e o saldo do mês
      // ignora os 900.
      expect(result.income.paid.toFixed(2)).toBe('3500.00');
      expect(result.expense.paid.toFixed(2)).toBe('2100.00');
      expect(result.balance.paid.toFixed(2)).toBe('1400.00');
      expect(result.transfers.paid.toFixed(2)).toBe('900.00');
      expect(result.transfers.count.paid).toBe(2);
    });

    describe('recorte por conta enxerga os DOIS lados da transferência', () => {
      it('filtra por origem OU destino, nunca só pela origem', async () => {
        const { qb } = mockRawRows([]);

        await service.getSummary(userId, {
          month: '2026-08-01',
          accountId: 1005,
        });

        // Só por `accountId`, a transferência RECEBIDA sumia do resumo, e
        // o crédito de uma venda de ativo — que tem accountId nulo e a
        // conta no destino — sumia por inteiro.
        const filtros = (qb.andWhere.mock.calls as unknown as string[][]).map(
          (c) => c[0],
        );
        expect(
          filtros.some(
            (f) =>
              f.includes('"accountId" = :accountId') &&
              f.includes('"destinationAccountId" = :accountId'),
          ),
        ).toBe(true);
      });

      it('quebra as transferências em entrada e saída', async () => {
        mockRawRows([
          {
            type: TransactionKind.TRANSFER,
            status: TransactionStatus.PAID,
            sum: '800.00',
            count: '3',
            sumIn: '500.00',
            countIn: '1',
            sumOut: '300.00',
            countOut: '2',
          },
        ]);

        const result = await service.getSummary(userId, {
          month: '2026-08-01',
          accountId: 1005,
        });

        // Um total que mistura entrada e saída não significa nada: R$ 0
        // tanto pode ser "não houve movimento" quanto "entrou e saiu o
        // mesmo valor".
        expect(result.transfersIn.paid.toFixed(2)).toBe('500.00');
        expect(result.transfersOut.paid.toFixed(2)).toBe('300.00');
        expect(result.transfersIn.count.paid).toBe(1);
        expect(result.transfersOut.count.paid).toBe(2);

        // Filtrando por UMA conta, as duas pernas são disjuntas: o CHECK
        // impede a mesma conta nos dois lados.
        expect(
          result.transfersIn.paid.plus(result.transfersOut.paid).toFixed(2),
        ).toBe(result.transfers.paid.toFixed(2));
      });

      it('a quebra por direção não contamina receita e despesa', async () => {
        mockRawRows([
          {
            type: TransactionType.EXPENSE,
            status: TransactionStatus.PAID,
            sum: '2100.00',
            count: '7',
            sumIn: '0',
            countIn: '0',
            sumOut: '0',
            countOut: '0',
          },
        ]);

        const result = await service.getSummary(userId, {
          month: '2026-08-01',
          accountId: 1005,
        });

        expect(result.expense.paid.toFixed(2)).toBe('2100.00');
        expect(result.transfersIn.paid.toFixed(2)).toBe('0.00');
        expect(result.transfersOut.paid.toFixed(2)).toBe('0.00');
      });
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

      const result = await service.getSummary(userId, { month: '2026-08-01' });

      expect(result.expense.canceled.toFixed(2)).toBe('999.00');
      expect(result.expense.count.canceled).toBe(4);
      expect(result.expense.total.toFixed(2)).toBe('100.00');
      expect(result.balance.total.toFixed(2)).toBe('-100.00');
    });

    it('mês sem movimento devolve zeros, nunca null', async () => {
      mockRawRows([]);

      const result = await service.getSummary(userId, { month: '2026-08-01' });

      expect(result.income.total.toFixed(2)).toBe('0.00');
      expect(result.expense.pending.toFixed(2)).toBe('0.00');
      expect(result.expense.count.pending).toBe(0);
      expect(result.balance.total.toFixed(2)).toBe('0.00');
    });

    it('sem month: não filtra por competência e referenceMonth é null', async () => {
      const { qb } = mockRawRows([]);

      const result = await service.getSummary(userId);

      expect(result.referenceMonth).toBeNull();
      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('normaliza qualquer dia do mês para o primeiro dia na consulta', async () => {
      const { qb } = mockRawRows([]);

      await service.getSummary(userId, { month: '2026-08-27' });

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

      const result = await service.getSummary(userId, { month: '2026-08-01' });

      // Em float, 0.10 - 0.20 daria -0.09999999999999998.
      expect(result.balance.paid.toFixed(2)).toBe('-0.10');
    });

    describe('byCategory', () => {
      const catRow = (
        over: Partial<{
          categoryId: number | null;
          orphanName: string | null;
          fallbackName: string | null;
          pending: string;
          paid: string;
          canceled: string;
          pendingCount: string;
          paidCount: string;
          canceledCount: string;
        }>,
      ) => ({
        categoryId: null,
        orphanName: null,
        fallbackName: 'Mercado',
        pending: '0',
        paid: '0',
        canceled: '0',
        pendingCount: '0',
        paidCount: '0',
        canceledCount: '0',
        ...over,
      });

      const expenseRows = (paid: string, pending = '0') => [
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.PAID,
          sum: paid,
          count: '1',
        },
        {
          type: TransactionType.EXPENSE,
          status: TransactionStatus.PENDING,
          sum: pending,
          count: '1',
        },
      ];

      it('decompõe a despesa e FECHA com expense.total', async () => {
        mockRawRows(expenseRows('2100.00', '800.00'), [
          catRow({
            categoryId: 1025,
            paid: '2100.00',
            pending: '800.00',
            paidCount: '7',
            pendingCount: '3',
          }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([category]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.sum.toFixed(2)).toBe('2900.00');
        expect(r.byCategory.expenseTotal.toFixed(2)).toBe('2900.00');
        expect(r.byCategory.difference.toFixed(2)).toBe('0.00');
        expect(r.byCategory.closes).toBe(true);
        expect(r.byCategory.categories[0].name).toBe('Mercado');
        expect(r.byCategory.categories[0].key).toBe('cat:1025');
        expect(r.byCategory.categories[0].totals.count.paid).toBe(7);
      });

      it('CANCELED fica fora do total da fatia, como no resto do resumo', async () => {
        mockRawRows(expenseRows('100.00'), [
          catRow({
            categoryId: 1025,
            paid: '100.00',
            canceled: '999.00',
            canceledCount: '2',
          }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([category]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.categories[0].totals.canceled.toFixed(2)).toBe(
          '999.00',
        );
        expect(r.byCategory.categories[0].totals.total.toFixed(2)).toBe(
          '100.00',
        );
        expect(r.byCategory.closes).toBe(true);
      });

      it('categoria ARQUIVADA entra na decomposição, marcada', async () => {
        // Omiti-la faria as partes deixarem de somar o total. Arquivar
        // impede lançamento novo; não apaga o mês passado.
        const arquivada = {
          ...category,
          archivedAt: new Date('2026-07-01T00:00:00.000Z'),
        } as Category;
        mockRawRows(expenseRows('500.00'), [
          catRow({ categoryId: 1025, paid: '500.00' }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([arquivada]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.categories).toHaveLength(1);
        expect(r.byCategory.categories[0].archived).toBe(true);
        expect(r.byCategory.closes).toBe(true);
      });

      it('despesa sem categoria vira fatia com o NOME CONGELADO, uma por nome', async () => {
        // O CHECK garante snapshot em toda não-transferência: a fatia
        // órfã nunca nasce anônima, e duas órfãs distintas não colapsam.
        mockRawRows(expenseRows('300.00'), [
          catRow({ orphanName: 'Mercado', paid: '200.00' }),
          catRow({ orphanName: 'Transporte', paid: '100.00' }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.categories.map((c) => c.name)).toEqual([
          'Mercado',
          'Transporte',
        ]);
        expect(r.byCategory.categories.map((c) => c.key)).toEqual([
          'orphan:Mercado',
          'orphan:Transporte',
        ]);
        expect(r.byCategory.categories.every((c) => c.orphaned)).toBe(true);
        expect(
          r.byCategory.categories.every((c) => c.categoryId === null),
        ).toBe(true);
        expect(r.byCategory.closes).toBe(true);
      });

      it('cadastro apagado é carregado com withDeleted, e a fatia mantém o nome', async () => {
        const apagada = {
          ...category,
          deletedAt: new Date('2026-07-01T00:00:00.000Z'),
        } as Category;
        mockRawRows(expenseRows('400.00'), [
          catRow({ categoryId: 1025, paid: '400.00' }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([apagada]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(categoriesRepo.find).toHaveBeenCalledWith(
          expect.objectContaining({ withDeleted: true }),
        );
        expect(r.byCategory.categories[0].name).toBe('Mercado');
      });

      it('categoria que nem com withDeleted aparece cai no snapshot, nunca anônima', async () => {
        mockRawRows(expenseRows('400.00'), [
          catRow({
            categoryId: 1025,
            fallbackName: 'Farmácia',
            paid: '400.00',
          }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.categories[0].name).toBe('Farmácia');
        expect(r.byCategory.categories[0].orphaned).toBe(true);
        expect(r.byCategory.categories[0].categoryId).toBeNull();
      });

      it('DIVERGÊNCIA sai no payload em vez de ficar implícita', async () => {
        // As duas agregações são independentes: se uma ganhar filtro que a
        // outra não tem, é aqui que aparece — e não numa barra que a tela
        // desenha como se somasse o total.
        mockRawRows(expenseRows('1000.00'), [
          catRow({ categoryId: 1025, paid: '900.00' }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([category]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.closes).toBe(false);
        expect(r.byCategory.difference.toFixed(2)).toBe('100.00');
      });

      it('ordena por total decrescente, com desempate determinístico por nome', async () => {
        mockRawRows(expenseRows('300.00'), [
          catRow({ orphanName: 'Zoo', paid: '100.00' }),
          catRow({ orphanName: 'Aluguel', paid: '100.00' }),
          catRow({ orphanName: 'Mercado', paid: '100.00' }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.categories.map((c) => c.name)).toEqual([
          'Aluguel',
          'Mercado',
          'Zoo',
        ]);
      });

      it('seleciona por type = EXPENSE: transferência nunca entra, sem filtro para esquecer', async () => {
        const { categoryQb } = mockRawRows([]);

        await service.getSummary(userId, { month: '2026-08-01' });

        expect(categoryQb.andWhere).toHaveBeenCalledWith(
          't.type = :expenseType',
          {
            expenseType: TransactionKind.EXPENSE,
          },
        );
      });

      it('o filtro de categoria chega nas DUAS agregações', async () => {
        // Numa só, o total e as partes seriam de recortes diferentes e o
        // bloco deixaria de fechar.
        const { qb, categoryQb } = mockRawRows([]);

        await service.getSummary(userId, {
          month: '2026-08-01',
          categoryId: 1025,
        });

        const args = { categoryId: 1025 };
        expect(qb.andWhere).toHaveBeenCalledWith(
          't."categoryId" = :categoryId',
          args,
        );
        expect(categoryQb.andWhere).toHaveBeenCalledWith(
          't."categoryId" = :categoryId',
          args,
        );
      });

      it('filtrando por categoria, o payload declara que a decomposição degenerou', async () => {
        mockRawRows(expenseRows('100.00'), [
          catRow({ categoryId: 1025, paid: '100.00' }),
        ]);
        categoriesRepo.find.mockResolvedValueOnce([category]);

        const r = await service.getSummary(userId, {
          month: '2026-08-01',
          categoryId: 1025,
        });

        expect(r.byCategory.categories).toHaveLength(1);
        expect(r.byCategory.closes).toBe(true);
        expect(r.byCategory.doesNotAnswer).toContain('uma fatia só');
      });

      it('a ressalva do estorno viaja no payload, sempre', async () => {
        // O `spent` do orçamento tem a mesma lacuna e não a declara; aqui
        // a tela recebe a ressalva junto com o número.
        mockRawRows([]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.doesNotAnswer).toContain('estorno');
        expect(r.byCategory.answers).toContain('categoria');
        // O texto é RENDERIZADO NA TELA como veio: crase de markdown sairia
        // desenhada, e nome de campo não diz nada a quem lê.
        expect(r.byCategory.doesNotAnswer).not.toContain('`');
      });

      it('mês sem despesa devolve lista vazia que fecha, não bloco ausente', async () => {
        mockRawRows([]);

        const r = await service.getSummary(userId, { month: '2026-08-01' });

        expect(r.byCategory.categories).toEqual([]);
        expect(r.byCategory.sum.toFixed(2)).toBe('0.00');
        expect(r.byCategory.closes).toBe(true);
      });
    });
  });

  describe('categoria arquivada não recebe lançamento novo', () => {
    const arquivada = {
      ...category,
      id: 1027,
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
        id: 1045,
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: 1025,
      });
      categoriesRepo.findOne.mockResolvedValueOnce(arquivada);

      await expect(
        service.update(1045, userId, { categoryId: arquivada.id }),
      ).rejects.toThrow(ConflictException);
    });

    it('transação existente segue editável em valor mesmo com a categoria arquivada', async () => {
      // Não mexe em categoryId: arquivar não congela o passado.
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 1045,
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: arquivada.id,
        accountId: account.id,
        amount: new Decimal('100.00'),
      });

      const result = await service.update(1045, userId, {
        amount: '150.00',
      });

      expect(result.amount.toFixed(2)).toBe('150.00');
    });
  });
  describe('conta de caixa obrigatória no lançamento', () => {
    const arquivada = {
      ...account,
      id: 1007,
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
          accountId: 1035,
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
        id: 1045,
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: category.id,
        accountId: account.id,
      });
      accountsRepo.findOne.mockResolvedValueOnce(arquivada);

      await expect(
        service.update(1045, userId, { accountId: arquivada.id }),
      ).rejects.toThrow(ConflictException);
    });

    it('move um lançamento PENDING para outra conta ativa', async () => {
      const outra = { ...account, id: 1006, name: 'Itaú' };
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 1045,
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: category.id,
        accountId: account.id,
      });
      accountsRepo.findOne.mockResolvedValueOnce(outra);

      const updated = await service.update(1045, userId, {
        accountId: outra.id,
      });

      expect(updated.accountId).toBe(outra.id);
    });

    it('lançamento existente em conta arquivada depois segue editável em valor', async () => {
      // Arquivar não congela o passado — mesma regra da categoria.
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 1045,
        userId,
        type: TransactionType.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: category.id,
        accountId: arquivada.id,
        amount: new Decimal('100.00'),
      });

      const result = await service.update(1045, userId, { amount: '150.00' });

      expect(result.amount.toFixed(2)).toBe('150.00');
      // Não consultou conta nenhuma: só o accountId explícito no corpo
      // dispara a checagem de arquivamento.
      expect(accountsRepo.findOne).not.toHaveBeenCalled();
    });
  });
  describe('transferência entre contas', () => {
    const destino = { ...account, id: 1006, name: 'Poupança' };

    const transferir = () =>
      service.createTransfer(userId, {
        description: 'Reserva do mês',
        fromAccountId: account.id,
        toAccountId: destino.id,
        amount: '500.00',
        competenceDate: '2026-08-05',
        dueDate: '2026-08-10',
      });

    beforeEach(() => {
      accountsRepo.findOne
        .mockResolvedValueOnce(account)
        .mockResolvedValueOnce(destino);
    });

    it('cria UM registro com origem e destino, sem categoria', async () => {
      const transfer = await transferir();

      // Um registro, não duas linhas: o invariante "mover dinheiro não
      // cria nem destrói dinheiro" é a própria linha.
      expect(transfer.type).toBe(TransactionKind.TRANSFER);
      expect(transfer.accountId).toBe(account.id);
      expect(transfer.destinationAccountId).toBe(destino.id);
      // Sem categoria é o que a mantém fora do relatório de gasto: o
      // `spent` do orçamento agrupa por categoryId.
      expect(transfer.categoryId).toBeNull();
      expect(transfer.categoryNameSnapshot).toBeNull();
    });

    it('nasce PENDING e não é parcelável', async () => {
      const transfer = await transferir();

      // Enquanto PENDING o dinheiro não está em nenhuma das duas contas,
      // que é a verdade de uma transferência agendada.
      expect(transfer.status).toBe(TransactionStatus.PENDING);
      expect(transfer.installmentTotal).toBe(1);
      expect(transfer.installmentPlanAmount).toBeNull();
      expect(transfer.parentTransactionId).toBeNull();
    });

    it('normaliza a competência para o dia 1, como todo lançamento', async () => {
      const transfer = await transferir();
      expect(transfer.competenceDate).toBe('2026-08-01');
    });

    it('recusa transferência para a própria conta', async () => {
      await expect(
        service.createTransfer(userId, {
          description: 'x',
          fromAccountId: account.id,
          toAccountId: account.id,
          amount: '10.00',
          competenceDate: '2026-08-01',
          dueDate: '2026-08-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('exige as DUAS contas ativas', async () => {
      accountsRepo.findOne.mockReset();
      accountsRepo.findOne
        .mockResolvedValueOnce(account)
        .mockResolvedValueOnce({
          ...destino,
          archivedAt: new Date('2026-08-01T00:00:00.000Z'),
        });

      await expect(transferir()).rejects.toThrow(ConflictException);
    });

    it('404 quando a conta de destino não é do usuário', async () => {
      accountsRepo.findOne.mockReset();
      accountsRepo.findOne
        .mockResolvedValueOnce(account)
        .mockResolvedValueOnce(null);

      await expect(transferir()).rejects.toThrow(NotFoundException);
    });

    it('recusa pôr categoria numa transferência', async () => {
      accountsRepo.findOne.mockReset();
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 1045,
        userId,
        type: TransactionKind.TRANSFER,
        status: TransactionStatus.PENDING,
        categoryId: null,
        accountId: account.id,
        destinationAccountId: destino.id,
      });

      await expect(
        service.update(1045, userId, { categoryId: category.id }),
      ).rejects.toThrow(BadRequestException);
    });

    it('recusa pôr conta de destino numa despesa', async () => {
      accountsRepo.findOne.mockReset();
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 1045,
        userId,
        type: TransactionKind.EXPENSE,
        status: TransactionStatus.PENDING,
        categoryId: category.id,
        accountId: account.id,
        destinationAccountId: null,
      });
      accountsRepo.findOne.mockResolvedValueOnce(destino);

      await expect(
        service.update(1045, userId, { destinationAccountId: destino.id }),
      ).rejects.toThrow(BadRequestException);
    });

    it('recusa editar a origem para a mesma conta do destino', async () => {
      accountsRepo.findOne.mockReset();
      transactionsRepo.findOne.mockResolvedValueOnce({
        id: 1045,
        userId,
        type: TransactionKind.TRANSFER,
        status: TransactionStatus.PENDING,
        categoryId: null,
        accountId: account.id,
        destinationAccountId: destino.id,
      });
      accountsRepo.findOne.mockResolvedValueOnce(destino);

      await expect(
        service.update(1045, userId, { accountId: destino.id }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('correção de lançamento pago (unpay)', () => {
    const paga = {
      id: 1045,
      userId,
      type: TransactionKind.EXPENSE,
      status: TransactionStatus.PAID,
      categoryId: 1025,
      accountId: 1005,
      amount: new Decimal('150.00'),
      paidAt: new Date('2026-08-10T12:00:00.000Z'),
    };

    it('devolve PAID para PENDING e limpa o paidAt', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({ ...paga });

      const result = await service.unpay(1045, userId);

      // Enquanto PENDING o valor sai do saldo da conta, que é a verdade:
      // o valor certo ainda não foi informado.
      expect(result.status).toBe(TransactionStatus.PENDING);
      expect(result.paidAt).toBeNull();
    });

    it('destrava a edição do valor, sem afrouxar a regra de PAID', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({ ...paga });
      const pendente = await service.unpay(1045, userId);

      transactionsRepo.findOne.mockResolvedValueOnce(pendente);
      const corrigida = await service.update(1045, userId, {
        amount: '120.00',
      });

      expect(corrigida.amount.toFixed(2)).toBe('120.00');
    });

    it('recusa desfazer o pagamento do que não está pago', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({
        ...paga,
        status: TransactionStatus.PENDING,
      });

      await expect(service.unpay(1045, userId)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('a recusa de editar PAID aponta o caminho do unpay', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({ ...paga });

      await expect(
        service.update(1045, userId, { amount: '120.00' }),
      ).rejects.toThrow(/desfaça o pagamento/i);
    });

    it('a recusa de excluir PAID aponta o mesmo caminho', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({ ...paga });

      await expect(service.remove(1045, userId)).rejects.toThrow(
        /Desfaça o pagamento/i,
      );
    });
  });
  describe('lançamento vinculado a operação de investimento', () => {
    const vinculado = {
      id: 1046,
      userId,
      type: TransactionKind.TRANSFER,
      status: TransactionStatus.PAID,
      categoryId: null,
      accountId: 1005,
      destinationAccountId: null,
      operationId: 1037,
      amount: new Decimal('3499.90'),
      paidAt: new Date('2026-01-05T12:00:00.000Z'),
    };

    // A linha pertence à OPERAÇÃO, não ao usuário: mexer nela por aqui
    // faria o caixa dizer uma coisa e o portfólio outra — dois números
    // discordando sobre o mesmo dinheiro, que é o defeito que a ponte
    // veio consertar.
    it.each([
      ['editar', () => service.update(1046, userId, { amount: '10.00' })],
      ['excluir', () => service.remove(1046, userId)],
      ['cancelar', () => service.cancel(1046, userId)],
      ['desfazer o pagamento', () => service.unpay(1046, userId)],
      ['pagar', () => service.markPaid(1046, userId, {})],
      [
        'editar a série',
        () => service.updateSeries(1046, userId, { description: 'x' }),
      ],
    ])('recusa %s a partir de Lançamentos', async (_label, act) => {
      transactionsRepo.findOne.mockResolvedValueOnce({ ...vinculado });

      await expect(act()).rejects.toThrow(ConflictException);
    });

    it('a recusa aponta a operação, para o front poder linkar', async () => {
      transactionsRepo.findOne.mockResolvedValueOnce({ ...vinculado });

      await expect(
        service.update(1046, userId, { amount: '10.00' }),
      ).rejects.toThrow(/operação nº 1037/);
    });
  });

  describe('compra no cartão de crédito', () => {
    const cartao: Account = {
      ...account,
      id: 1024,
      name: 'Nubank Cartão',
      type: AccountType.CREDIT_CARD,
      closingDay: 25,
      dueDay: 5,
    };

    const compra = {
      type: TransactionType.EXPENSE,
      description: 'Mercado',
      categoryId: category.id,
      accountId: cartao.id,
      amount: '300.00',
      purchaseDate: '2026-08-26',
    };

    it('deriva a fatura pela regra de fechamento e nasce PAGA na data da compra', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao);

      const [tx] = await service.createCardPurchase(userId, compra);

      // 26/08 passou do fechamento (25): fecha em 25/09 e vence em 05/10.
      expect(tx.competenceDate).toBe('2026-10-01');
      expect(tx.dueDate).toBe('2026-10-05');
      expect(tx.status).toBe(TransactionStatus.PAID);
      expect(tx.paidAt?.toISOString().slice(0, 10)).toBe('2026-08-26');
      expect(tx.accountId).toBe(cartao.id);
      expect(tx.destinationAccountId).toBeNull();
    });

    it('compra ANTES do fechamento cai na fatura anterior', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao);

      const [tx] = await service.createCardPurchase(userId, {
        ...compra,
        purchaseDate: '2026-08-24',
      });

      expect(tx.competenceDate).toBe('2026-09-01');
    });

    it('cada parcela cai na fatura seguinte, e todas nascem pagas', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao);

      const parcelas = await service.createCardPurchase(userId, {
        ...compra,
        amount: '1200.00',
        installmentTotal: 12,
      });

      expect(parcelas).toHaveLength(12);
      expect(parcelas.map((p) => p.competenceDate)).toEqual([
        '2026-10-01',
        '2026-11-01',
        '2026-12-01',
        '2027-01-01',
        '2027-02-01',
        '2027-03-01',
        '2027-04-01',
        '2027-05-01',
        '2027-06-01',
        '2027-07-01',
        '2027-08-01',
        '2027-09-01',
      ]);
      expect(parcelas.every((p) => p.status === TransactionStatus.PAID)).toBe(
        true,
      );
      // A data da compra é a MESMA em todas: o fato aconteceu uma vez.
      expect(new Set(parcelas.map((p) => p.paidAt?.toISOString())).size).toBe(
        1,
      );
      const soma = parcelas.reduce(
        (total, p) => total.plus(p.amount),
        new Decimal(0),
      );
      expect(soma.toFixed(2)).toBe('1200.00');
    });

    it('o vencimento das parcelas sai sempre do original, sem drift de mês curto', async () => {
      accountsRepo.findOne.mockResolvedValueOnce({
        ...cartao,
        closingDay: 20,
        dueDay: 31,
      });

      const parcelas = await service.createCardPurchase(userId, {
        ...compra,
        purchaseDate: '2026-12-15',
        installmentTotal: 4,
      });

      // 31/12, 31/01, 28/02 (clampado) e 31/03 — a de março volta a 31
      // porque a soma é sempre a partir do original, nunca do anterior.
      expect(parcelas.map((p) => p.dueDate)).toEqual([
        '2026-12-31',
        '2027-01-31',
        '2027-02-28',
        '2027-03-31',
      ]);
    });

    it('estorno é INCOME e cai na fatura aberta na data em que aconteceu', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao);
      categoriesRepo.findOne.mockResolvedValueOnce({
        ...category,
        type: TransactionType.INCOME,
        name: 'Estorno',
      });

      const [tx] = await service.createCardPurchase(userId, {
        ...compra,
        type: TransactionType.INCOME,
        description: 'Estorno mercado',
        purchaseDate: '2026-09-10',
      });

      expect(tx.type).toBe(TransactionKind.INCOME);
      expect(tx.competenceDate).toBe('2026-10-01');
    });

    it('recusa conta de caixa, apontando POST /transactions', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(account);

      await expect(
        service.createCardPurchase(userId, {
          ...compra,
          accountId: account.id,
        }),
      ).rejects.toThrow(/não é um cartão de crédito/);
    });
  });

  describe('cartão nas rotas que já existiam', () => {
    const cartao: Account = {
      ...account,
      id: 1024,
      name: 'Nubank Cartão',
      type: AccountType.CREDIT_CARD,
      closingDay: 25,
      dueDay: 5,
    };

    it('POST /transactions recusa cartão apontando a rota de compra', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao);

      await expect(
        service.create(userId, {
          type: TransactionType.EXPENSE,
          description: 'Mercado',
          categoryId: category.id,
          accountId: cartao.id,
          amount: '100.00',
          competenceDate: '2026-08-01',
          dueDate: '2026-08-10',
        }),
      ).rejects.toThrow(/registre como compra no cartão/i);
    });

    it('transferência PARA o cartão é permitida — é o pagamento da fatura', async () => {
      accountsRepo.findOne.mockReset();
      accountsRepo.findOne
        .mockResolvedValueOnce(account)
        .mockResolvedValueOnce(cartao);

      const transfer = await service.createTransfer(userId, {
        description: 'Pagamento fatura outubro',
        fromAccountId: account.id,
        toAccountId: cartao.id,
        amount: '1170.00',
        competenceDate: '2026-10-15',
        dueDate: '2026-10-05',
      });

      expect(transfer.destinationAccountId).toBe(cartao.id);
      // A competência é o VÍNCULO com a fatura quitada.
      expect(transfer.competenceDate).toBe('2026-10-01');
      expect(transfer.categoryId).toBeNull();
    });

    it('transferência A PARTIR do cartão é recusada', async () => {
      accountsRepo.findOne.mockReset();
      accountsRepo.findOne
        .mockResolvedValueOnce(cartao)
        .mockResolvedValueOnce(account);

      await expect(
        service.createTransfer(userId, {
          description: 'Saque',
          fromAccountId: cartao.id,
          toAccountId: account.id,
          amount: '100.00',
          competenceDate: '2026-10-01',
          dueDate: '2026-10-05',
        }),
      ).rejects.toThrow(/não pode ser a ORIGEM/);
    });
  });

  /**
   * O teste do ramo "categoria não encontrada" acima manda o mock devolver
   * null: ele prova o RAMO, e nada sobre o filtro — por isso o nome dele
   * deixou de dizer "para o usuário".
   *
   * Quem prova o filtro é este bloco, com o fake que APLICA o `where`: a
   * categoria e a conta do outro usuário existem na lista, e só o
   * `userId` decide. Mutação que prova: tirar `userId` de qualquer um dos
   * dois `where` derruba os testes correspondentes.
   */
  describe('isolamento por usuário', () => {
    const OUTRO = 2047;
    const categoriaDoOutro = {
      ...category,
      id: 1026,
      userId: OUTRO,
      name: 'Mercado do outro',
    };
    const contaDoOutro = {
      ...account,
      id: 1006,
      userId: OUTRO,
      name: 'Conta do outro',
    };

    let isolado: TransactionsService;

    const lancamento = (over: Record<string, unknown> = {}) => ({
      type: TransactionType.EXPENSE,
      description: 'x',
      categoryId: category.id,
      accountId: account.id,
      amount: '10.00',
      competenceDate: '2026-08-01',
      dueDate: '2026-08-01',
      ...over,
    });

    beforeEach(async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          TransactionsService,
          {
            provide: getRepositoryToken(Transaction),
            useValue: transactionsRepo,
          },
          {
            provide: getRepositoryToken(Category),
            useValue: inMemoryRepository<Category>([
              category,
              categoriaDoOutro,
            ]),
          },
          {
            provide: getRepositoryToken(Account),
            useValue: inMemoryRepository<Account>([account, contaDoOutro]),
          },
          { provide: RecurrencesService, useValue: recurrencesFake() },
          {
            provide: getRepositoryToken(RecurrenceRule),
            useValue: { find: jest.fn().mockResolvedValue([]) },
          },
        ],
      }).compile();
      isolado = moduleRef.get(TransactionsService);
    });

    it('404 ao lançar em categoria de outro usuário', async () => {
      await expect(
        isolado.create(
          userId,
          lancamento({ categoryId: categoriaDoOutro.id }) as never,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('404 ao lançar em conta de outro usuário', async () => {
      await expect(
        isolado.create(
          userId,
          lancamento({ accountId: contaDoOutro.id }) as never,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('lança normalmente na própria categoria e conta', async () => {
      // Sem este, os dois acima passariam com um service que recusa tudo.
      await expect(isolado.create(userId, lancamento())).resolves.toHaveLength(
        1,
      );
    });
  });

  /**
   * NASCER PAGO, EM UMA CHAMADA.
   *
   * Registrar o que JÁ aconteceu custava criar e depois `PATCH /:id/pay`,
   * com uma janela real entre as duas: falhando a segunda, sobra um
   * lançamento pendente que ninguém pediu. Medido no aloca-web em
   * 30/08/2026 — era o defeito do pagamento de fatura, que a fatura só
   * conta PAGA.
   */
  describe('nascer pago com paidAt', () => {
    it('lançamento com paidAt nasce PAID, e a data é a informada', async () => {
      const [tx] = await service.create(userId, {
        type: TransactionType.EXPENSE,
        description: 'Mercado de ontem',
        categoryId: category.id,
        accountId: account.id,
        amount: '150.00',
        competenceDate: '2026-08-17',
        dueDate: '2026-08-20',
        paidAt: '2026-08-20T12:00:00.000Z',
      });

      expect(tx.status).toBe(TransactionStatus.PAID);
      expect(tx.paidAt?.toISOString()).toBe('2026-08-20T12:00:00.000Z');
    });

    it('TESTE PELO NEGATIVO: sem paidAt continua nascendo PENDENTE', async () => {
      // O agendamento não pode virar pagamento por conveniência do default.
      const [tx] = await service.create(userId, {
        type: TransactionType.EXPENSE,
        description: 'Aluguel do mês que vem',
        categoryId: category.id,
        accountId: account.id,
        amount: '150.00',
        competenceDate: '2026-09-01',
        dueDate: '2026-09-05',
      });

      expect(tx.status).toBe(TransactionStatus.PENDING);
      expect(tx.paidAt).toBeNull();
    });

    /**
     * A RECUSA É A RESPOSTA CERTA, e não uma escolha em silêncio: marcar as
     * doze parcelas quitaria um ano de dívida futura; marcar só a primeira é
     * regra que ninguém pediu. As duas leituras são plausíveis, então quem
     * decide não pode ser a API.
     */
    it('TESTE PELO NEGATIVO: paidAt com parcelamento é RECUSADO, não interpretado', async () => {
      await expect(
        service.create(userId, {
          type: TransactionType.EXPENSE,
          description: 'Notebook em 12x',
          categoryId: category.id,
          accountId: account.id,
          amount: '1200.00',
          competenceDate: '2026-08-05',
          dueDate: '2026-08-10',
          installmentTotal: 12,
          paidAt: '2026-08-10T12:00:00.000Z',
        }),
      ).rejects.toThrow(/parcelado não pode nascer pago/);
    });

    it('installmentTotal 1 com paidAt passa: não há parcela futura para quitar', async () => {
      // O limite é o parcelamento de verdade, não a presença do campo.
      const [tx] = await service.create(userId, {
        type: TransactionType.EXPENSE,
        description: 'Compra à vista',
        categoryId: category.id,
        accountId: account.id,
        amount: '150.00',
        competenceDate: '2026-08-17',
        dueDate: '2026-08-20',
        installmentTotal: 1,
        paidAt: '2026-08-20T12:00:00.000Z',
      });

      expect(tx.status).toBe(TransactionStatus.PAID);
    });

    describe('transferência', () => {
      const destino = { ...account, id: 1007, name: 'Cartão' };

      beforeEach(() => {
        accountsRepo.findOne
          .mockResolvedValueOnce(account)
          .mockResolvedValueOnce(destino);
      });

      it('nasce PAGA com paidAt — o caso do pagamento de fatura', async () => {
        const transfer = await service.createTransfer(userId, {
          description: 'Pagamento da fatura de Setembro de 2026',
          fromAccountId: account.id,
          toAccountId: destino.id,
          amount: '100.00',
          competenceDate: '2026-09-01',
          dueDate: '2026-09-11',
          paidAt: '2026-08-30T12:00:00.000Z',
        });

        expect(transfer.status).toBe(TransactionStatus.PAID);
        expect(transfer.paidAt?.toISOString()).toBe('2026-08-30T12:00:00.000Z');
      });

      it('TESTE PELO NEGATIVO: sem paidAt a transferência segue PENDENTE', async () => {
        const transfer = await service.createTransfer(userId, {
          description: 'Reserva agendada',
          fromAccountId: account.id,
          toAccountId: destino.id,
          amount: '100.00',
          competenceDate: '2026-09-01',
          dueDate: '2026-09-11',
        });

        expect(transfer.status).toBe(TransactionStatus.PENDING);
        expect(transfer.paidAt).toBeNull();
      });
    });
  });

  /**
   * ⚠️ REGRA APAGADA COM LANÇAMENTO VIVO É O ESTADO NORMAL, não a
   * exceção: excluir uma regra apaga as ocorrências FUTURAS pendentes e
   * deixa as passadas em pé, com o vínculo preservado de propósito.
   *
   * Se a leitura carregasse a regra sem `withDeleted`, a lista perderia a
   * origem da linha — e num `innerJoin` perderia a LINHA. É o defeito da
   * corretora apagada derrubando `listPositions` e o dashboard junto, com
   * outro cadastro.
   */
  describe('lançamento gerado por regra apagada', () => {
    const linhaDeRegra = {
      id: 1,
      userId: 'user-1',
      recurrenceId: 42,
      competenceDate: '2026-08-01',
    } as unknown as Transaction;

    const regraApagada = {
      id: 42,
      description: 'Aluguel',
      deletedAt: new Date('2026-09-01T00:00:00.000Z'),
    } as RecurrenceRule;

    beforeEach(() => {
      transactionsRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([linhaDeRegra]),
      });
    });

    it('não some da lista, e traz a regra apagada com o deletedAt', async () => {
      rulesRepo.find.mockResolvedValue([regraApagada]);

      const linhas = await service.findAll('user-1' as never, {});

      expect(linhas).toHaveLength(1);
      expect(
        (linhas[0] as unknown as { recurrence: { deletedAt: Date } }).recurrence
          .deletedAt,
      ).toEqual(regraApagada.deletedAt);
    });

    it('a regra é buscada COM os apagados, e em UMA consulta', async () => {
      // DUAS linhas de DUAS regras: com uma só, uma consulta por linha e
      // uma consulta em lote dariam o mesmo número, e o teste não
      // distinguiria N+1 de lote — medido.
      const outraLinha = {
        id: 2,
        userId: 'user-1',
        recurrenceId: 43,
        competenceDate: '2026-08-01',
      } as unknown as Transaction;
      transactionsRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([linhaDeRegra, outraLinha]),
      });
      rulesRepo.find.mockResolvedValue([
        regraApagada,
        { id: 43, description: 'Netflix', deletedAt: null } as RecurrenceRule,
      ]);

      await service.findAll('user-1' as never, {});

      expect(rulesRepo.find).toHaveBeenCalledTimes(1);
      expect(rulesRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ withDeleted: true }),
      );
    });

    /**
     * Estado impossível (a FK é SET NULL e a exclusão é soft), e mesmo
     * assim a linha fica: ela é um lançamento de verdade, e perder a
     * origem é menos grave que perder o lançamento.
     */
    it('regra sumida de vez não derruba a linha', async () => {
      rulesRepo.find.mockResolvedValue([]);

      const linhas = await service.findAll('user-1' as never, {});

      expect(linhas).toHaveLength(1);
      expect(
        (linhas[0] as unknown as { recurrence: unknown }).recurrence,
      ).toBeNull();
    });
  });

  /**
   * ⚠️ ESTA LEITURA GRAVA quando o mês pedido passa do horizonte, e é o
   * único jeito de a série recorrente avançar sem CRON. Sem o gatilho,
   * `?month=` de um mês distante viria vazio — e vazio é
   * indistinguível de "não há nada nesse mês".
   *
   * Sem `month` NÃO grava: o horizonte já cobre o que a soma geral
   * enxerga, e completar a série a cada abertura de tela seria escrita
   * numa leitura sem nada a ganhar.
   */
  describe('completar a série numa leitura', () => {
    beforeEach(() => {
      transactionsRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      });
    });

    it('com month, completa a série ATÉ o mês pedido', async () => {
      await service.findAll('user-1' as never, { month: '2028-03-01' });

      expect(recurrences.topUp).toHaveBeenCalledWith('user-1', '2028-03-01');
    });

    it('sem month, não grava nada', async () => {
      await service.findAll('user-1' as never, {});

      expect(recurrences.topUp).not.toHaveBeenCalled();
    });
  });
});
