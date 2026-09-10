import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { BudgetsService } from './budgets.service';
import { Budget } from './entities/budget.entity';
import {
  Category,
  TransactionType,
} from '../transactions/entities/category.entity';
import { Transaction } from '../transactions/entities/transaction.entity';

describe('BudgetsService', () => {
  let service: BudgetsService;
  let budgetsRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
  };
  let categoriesRepo: { findOne: jest.Mock };
  let transactionsRepo: { createQueryBuilder: jest.Mock };
  let queryBuilder: {
    select: jest.Mock;
    addSelect: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    groupBy: jest.Mock;
    getRawMany: jest.Mock;
  };

  const userId = 1047;
  const category = {
    id: 1025,
    userId,
    name: 'Mercado',
    type: TransactionType.EXPENSE,
  } as Category;

  beforeEach(async () => {
    queryBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest
        .fn()
        .mockResolvedValue([{ categoryId: 1025, spent: '300.00' }]),
    };

    budgetsRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([
        {
          id: 1020,
          userId,
          categoryId: 1025,
          referenceMonth: '2026-08-01',
          limitAmount: new Decimal('500.00'),
        },
      ]),
      create: jest.fn((data: Partial<Budget>): Budget => data as Budget),
      save: jest.fn((data: Budget): Promise<Budget> =>
        Promise.resolve({ ...data, id: data.id ?? 'b-1' }),
      ),
      delete: jest.fn(),
    };
    categoriesRepo = { findOne: jest.fn().mockResolvedValue(category) };
    transactionsRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BudgetsService,
        { provide: getRepositoryToken(Budget), useValue: budgetsRepo },
        { provide: getRepositoryToken(Category), useValue: categoriesRepo },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
      ],
    }).compile();

    service = moduleRef.get(BudgetsService);
  });

  it('cria um novo orçamento quando não existe para o mês/categoria', async () => {
    budgetsRepo.findOne.mockResolvedValueOnce(null);

    const result = await service.upsert(userId, {
      categoryId: 1025,
      referenceMonth: '2026-08-15',
      limitAmount: '500.00',
    });

    expect(result.referenceMonth).toBe('2026-08-01');
    expect(result.limitAmount.toFixed(2)).toBe('500.00');
  });

  it('atualiza o orçamento existente em vez de duplicar', async () => {
    const existing = {
      id: 1020,
      userId,
      categoryId: 1025,
      referenceMonth: '2026-08-01',
      limitAmount: new Decimal('500.00'),
    } as unknown as Budget;
    budgetsRepo.findOne.mockResolvedValueOnce(existing);

    await service.upsert(userId, {
      categoryId: 1025,
      referenceMonth: '2026-08-01',
      limitAmount: '800.00',
    });

    expect(budgetsRepo.create).not.toHaveBeenCalled();
    expect(existing.limitAmount.toFixed(2)).toBe('800.00');
  });

  it('rejeita orçamento para categoria inexistente', async () => {
    categoriesRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.upsert(userId, {
        categoryId: 1035,
        referenceMonth: '2026-08-01',
        limitAmount: '100.00',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('agrega o gasto do mês por categoria, ignorando transações canceladas via query', async () => {
    const result = await service.findForMonth(userId, '2026-08-17');

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      't.status != :canceled',
      expect.objectContaining({ canceled: 'CANCELED' }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].spent.toFixed(2)).toBe('300.00');
  });

  it('transferência não entra no gasto por categoria', async () => {
    // Transferência tem categoryId nulo (garantido pelo CHECK
    // `chk_transactions_transfer_shape`), então cai num grupo que nenhum
    // orçamento consulta. A exclusão é por CONSTRUÇÃO: não há filtro de
    // tipo nesta query para alguém esquecer de manter ao mexer nela.
    queryBuilder.getRawMany.mockResolvedValueOnce([
      { categoryId: 1025, spent: '300.00' },
      { categoryId: null, spent: '900.00' },
    ]);

    const result = await service.findForMonth(userId, '2026-08-17');

    expect(result[0].spent.toFixed(2)).toBe('300.00');
  });

  it('retorna spent zero para orçamento sem transações no mês', async () => {
    queryBuilder.getRawMany.mockResolvedValueOnce([]);

    const result = await service.findForMonth(userId, '2026-08-17');

    expect(result[0].spent.toFixed(2)).toBe('0.00');
  });

  /**
   * ⚠️ A DIVERGÊNCIA QUE ESTE BLOCO FECHOU.
   *
   * `spent` somava TUDO que não fosse CANCELED e o `byCategory` do resumo
   * já selecionava `EXPENSE`: dois números respondendo à mesma pergunta
   * sobre a mesma categoria, capazes de discordar — e só um declarava a
   * lacuna.
   *
   * O teste unitário prova que o service PEDE a seleção por tipo; que a
   * LINHA de receita não volta, só o banco prova, e isso está em
   * `budget-spent-agreement.spec.ts`, que roda contra Postgres real.
   */
  it('soma SELECIONANDO despesa, e não excluindo os outros tipos', async () => {
    await service.findForMonth(userId, '2026-08-17');

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      't.type = :expenseType',
      expect.objectContaining({ expenseType: 'EXPENSE' }),
    );
  });

  it('toda linha declara o que o gasto NÃO responde', async () => {
    const [linha] = await service.findForMonth(userId, '2026-08-17');

    // A mesma frase do `byCategory`: os dois são a mesma conta agora, e
    // frases diferentes fariam a tela parecer ter duas.
    expect(linha.doesNotAnswer).toContain('Só despesa');
    expect(linha.doesNotAnswer).toContain('estorno');
  });

  describe('orçamento em categoria de RECEITA', () => {
    const receita = {
      id: 1099,
      userId,
      name: 'Salário',
      type: TransactionType.INCOME,
    } as Category;

    it('é recusado na criação: o gasto seria sempre zero', async () => {
      categoriesRepo.findOne.mockResolvedValueOnce(receita);

      await expect(
        service.upsert(userId, {
          categoryId: 1099,
          referenceMonth: '2026-08-01',
          limitAmount: '1000.00',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    /**
     * O que já estiver gravado não some nem estoura: passa a somar zero
     * — que é o número certo — e DIZ por quê. Zero silencioso pareceria
     * um orçamento folgado, que é a leitura oposta à verdade.
     */
    it('o herdado soma zero e diz por quê, em vez de zerar calado', async () => {
      budgetsRepo.find.mockResolvedValueOnce([
        {
          id: 1021,
          userId,
          categoryId: 1099,
          referenceMonth: '2026-08-01',
          limitAmount: new Decimal('1000.00'),
          category: receita,
        },
      ]);

      const [linha] = await service.findForMonth(userId, '2026-08-01');

      expect(linha.spent.toFixed(2)).toBe('0.00');
      expect(linha.unsupportedCategory).toContain('Salário');
      expect(linha.unsupportedCategory).toContain('receita');
    });

    it('o orçamento normal NÃO carrega o aviso', async () => {
      budgetsRepo.find.mockResolvedValueOnce([
        {
          id: 1020,
          userId,
          categoryId: 1025,
          referenceMonth: '2026-08-01',
          limitAmount: new Decimal('500.00'),
          category,
        },
      ]);

      const [linha] = await service.findForMonth(userId, '2026-08-01');

      expect(linha.unsupportedCategory).toBeUndefined();
    });
  });
});
