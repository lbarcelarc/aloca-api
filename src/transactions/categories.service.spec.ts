import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { IsNull } from 'typeorm';
import { CategoriesService } from './categories.service';
import { Category, TransactionType } from './entities/category.entity';
import { Transaction } from './entities/transaction.entity';
import { Budget } from '../budgets/entities/budget.entity';
import { RecurrencesService } from '../recurrences/recurrences.service';
import { DEFAULT_CATEGORIES } from './default-categories';

describe('CategoriesService', () => {
  let service: CategoriesService;
  let categoriesRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    softDelete: jest.Mock;
  };
  let transactionsRepo: { count: jest.Mock };
  let budgetsRepo: { count: jest.Mock };

  const userId = 1047;

  const categoria = (over: Partial<Category> = {}): Category =>
    ({
      id: 1025,
      userId,
      name: 'Mercado',
      type: TransactionType.EXPENSE,
      color: null,
      icon: null,
      isDefault: false,
      archivedAt: null,
      ...over,
    }) as Category;

  beforeEach(async () => {
    categoriesRepo = {
      create: jest.fn((data: unknown) => data),
      save: jest.fn((data: unknown) => Promise.resolve(data)),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      softDelete: jest.fn(),
    };
    transactionsRepo = { count: jest.fn().mockResolvedValue(0) };
    budgetsRepo = { count: jest.fn().mockResolvedValue(0) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CategoriesService,
        { provide: getRepositoryToken(Category), useValue: categoriesRepo },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        { provide: getRepositoryToken(Budget), useValue: budgetsRepo },
        {
          // Zero regras é o estado sem recorrência; os testes de
          // recorrência vivem no spec do próprio módulo.
          provide: RecurrencesService,
          useValue: {
            countByCategory: jest.fn().mockResolvedValue(0),
            countActiveByCategory: jest.fn().mockResolvedValue(0),
            suspendByCategory: jest.fn().mockResolvedValue(0),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(CategoriesService);
  });

  describe('createDefaults — semeadura', () => {
    it('semeia as 17 categorias, todas com isDefault', async () => {
      const result = await service.createDefaults(userId);

      expect(result).toHaveLength(17);
      expect(result.every((c) => c.isDefault === true)).toBe(true);
      expect(result.every((c) => c.userId === userId)).toBe(true);
    });

    it('semeia 12 despesas e 5 receitas', async () => {
      const result = await service.createDefaults(userId);

      const despesas = result.filter((c) => c.type === TransactionType.EXPENSE);
      const receitas = result.filter((c) => c.type === TransactionType.INCOME);
      expect(despesas).toHaveLength(12);
      expect(receitas).toHaveLength(5);
    });

    it('grava tudo numa chamada só, não uma por categoria', async () => {
      await service.createDefaults(userId);

      expect(categoriesRepo.save).toHaveBeenCalledTimes(1);
      const [primeiroArgumento] = categoriesRepo.save.mock.calls[0] as [
        unknown,
      ];
      expect(Array.isArray(primeiroArgumento)).toBe(true);
    });

    it('usa o EntityManager quando recebe um (transação do cadastro)', async () => {
      const repoDaTransacao = {
        create: jest.fn((data: unknown) => data),
        save: jest.fn((data: unknown) => Promise.resolve(data)),
      };
      const manager = {
        getRepository: jest.fn().mockReturnValue(repoDaTransacao),
      };

      await service.createDefaults(userId, manager as never);

      // Precisa gravar pelo repositório da transação, não pelo global —
      // é o que garante o rollback junto com usuário e carteira.
      expect(repoDaTransacao.save).toHaveBeenCalledTimes(1);
      expect(categoriesRepo.save).not.toHaveBeenCalled();
    });

    it('não semeia categoria de rendimento/investimento (evita contar o mesmo dinheiro duas vezes)', () => {
      const proibidas = /rendiment|investiment|dividend|jcp|juros sobre/i;

      expect(
        DEFAULT_CATEGORIES.filter((c) => proibidas.test(c.name)),
      ).toHaveLength(0);
    });

    it('"Outros" existe nos dois tipos', () => {
      const outros = DEFAULT_CATEGORIES.filter((c) => c.name === 'Outros');

      expect(outros).toHaveLength(2);
      expect(new Set(outros.map((c) => c.type)).size).toBe(2);
    });

    it('não colide com a unique (nome+tipo único dentro da lista)', () => {
      const chaves = DEFAULT_CATEGORIES.map((c) => `${c.type}:${c.name}`);

      expect(new Set(chaves).size).toBe(chaves.length);
    });
  });

  describe('findAll — filtro de arquivadas', () => {
    it('sem parâmetro, lista só as ativas', async () => {
      await service.findAll(userId);

      expect(categoriesRepo.find).toHaveBeenCalledWith({
        where: { userId, archivedAt: IsNull() },
        order: { name: 'ASC' },
      });
    });

    it('com includeArchived, não filtra por archivedAt', async () => {
      await service.findAll(userId, true);

      expect(categoriesRepo.find).toHaveBeenCalledWith({
        where: { userId },
        order: { name: 'ASC' },
      });
    });
  });

  describe('archive / unarchive', () => {
    it('arquivar grava o instante', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria());

      const result = await service.archive(1025, userId);

      expect(result.archivedAt).toBeInstanceOf(Date);
    });

    it('arquivar duas vezes é no-op (idempotente)', async () => {
      const jaArquivada = new Date('2026-01-01T00:00:00.000Z');
      categoriesRepo.findOne.mockResolvedValue(
        categoria({ archivedAt: jaArquivada }),
      );

      const result = await service.archive(1025, userId);

      expect(result.archivedAt).toBe(jaArquivada);
      expect(categoriesRepo.save).not.toHaveBeenCalled();
    });

    it('desarquivar limpa o instante', async () => {
      categoriesRepo.findOne.mockResolvedValue(
        categoria({ archivedAt: new Date() }),
      );

      const result = await service.unarchive(1025, userId);

      expect(result.archivedAt).toBeNull();
    });

    it('desarquivar não checa nome: o nome ficou reservado o tempo todo', async () => {
      categoriesRepo.findOne.mockResolvedValue(
        categoria({ archivedAt: new Date() }),
      );

      await expect(service.unarchive(1025, userId)).resolves.toBeDefined();
    });

    it('categoria semeada pode ser arquivada (é a saída para se livrar dela)', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria({ isDefault: true }));

      const result = await service.archive(1025, userId);

      expect(result.archivedAt).toBeInstanceOf(Date);
    });
  });

  describe('remove — as três recusas', () => {
    it('exclui categoria sem histórico', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria());

      await service.remove(1025, userId);

      expect(categoriesRepo.softDelete).toHaveBeenCalledWith({
        id: 1025,
        userId,
      });
    });

    it('recusa categoria semeada, sugerindo arquivar', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria({ isDefault: true }));

      await expect(service.remove(1025, userId)).rejects.toThrow(
        ConflictException,
      );
      await expect(service.remove(1025, userId)).rejects.toThrow(/[Aa]rquive/);
      expect(categoriesRepo.softDelete).not.toHaveBeenCalled();
    });

    it('recusa categoria com transação', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria());
      transactionsRepo.count.mockResolvedValue(3);

      await expect(service.remove(1025, userId)).rejects.toThrow(
        ConflictException,
      );
      expect(categoriesRepo.softDelete).not.toHaveBeenCalled();
    });

    it('conta transação de QUALQUER status — não filtra por status', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria());

      await service.remove(1025, userId);

      // O where não pode ter status: uma transação CANCELED também bloqueia.
      expect(transactionsRepo.count).toHaveBeenCalledWith({
        where: { userId, categoryId: 1025 },
      });
    });

    it('recusa categoria com orçamento, mesmo sem nenhuma transação', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria());
      transactionsRepo.count.mockResolvedValue(0);
      budgetsRepo.count.mockResolvedValue(1);

      await expect(service.remove(1025, userId)).rejects.toThrow(
        ConflictException,
      );
      expect(categoriesRepo.softDelete).not.toHaveBeenCalled();
    });

    it('categoria inexistente vira 404', async () => {
      categoriesRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(1025, userId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('create — nome ocupado por arquivada', () => {
    it('cria quando o nome está livre', async () => {
      const result = await service.create(userId, {
        name: 'Pets',
        type: TransactionType.EXPENSE,
      });

      expect(result).toMatchObject({ name: 'Pets', isDefault: false });
    });

    it('nunca deixa o cliente criar categoria com isDefault', async () => {
      const result = await service.create(userId, {
        name: 'Pets',
        type: TransactionType.EXPENSE,
        ...({ isDefault: true } as object),
      });

      expect(result.isDefault).toBe(false);
    });

    it('nome ocupado por ATIVA: 409 genérico', async () => {
      categoriesRepo.findOne.mockResolvedValue(categoria());

      await expect(
        service.create(userId, {
          name: 'Mercado',
          type: TransactionType.EXPENSE,
        }),
      ).rejects.toThrow(/[Jj]á existe uma categoria com esse nome/);
    });

    it('nome ocupado por ARQUIVADA: 409 mandando desarquivar', async () => {
      categoriesRepo.findOne.mockResolvedValue(
        categoria({ archivedAt: new Date() }),
      );

      await expect(
        service.create(userId, {
          name: 'Mercado',
          type: TransactionType.EXPENSE,
        }),
      ).rejects.toThrow(/arquivada.*[Dd]esarquive/s);
    });
  });
});
