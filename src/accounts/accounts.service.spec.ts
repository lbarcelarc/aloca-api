import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import { AccountsService } from './accounts.service';
import { Account, AccountType } from './entities/account.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import { RecurrencesService } from '../recurrences/recurrences.service';
import { AccountBalanceService } from './account-balance.service';
import { inMemoryRepository } from '../common/testing/in-memory-repository.fake';

/**
 * A recorrência entra em `AccountsService` por duas portas — a guarda de
 * exclusão e a contagem de ocorrências futuras no aviso do cartão. O fake
 * devolve ZERO nas duas, que é o estado sem regra nenhuma: os testes que
 * exercitam recorrência sobrescrevem o que precisam.
 */
function recurrencesFake(): Partial<RecurrencesService> {
  return {
    countByAccount: jest.fn().mockResolvedValue(0),
    countActiveByAccount: jest.fn().mockResolvedValue(0),
    suspendByAccount: jest.fn().mockResolvedValue(0),
    countFutureOccurrences: jest.fn().mockResolvedValue(0),
  };
}

describe('AccountsService', () => {
  let service: AccountsService;
  let accountsRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    softRemove: jest.Mock;
  };
  let transactionsRepo: { count: jest.Mock; createQueryBuilder: jest.Mock };
  let balances: { getBalance: jest.Mock };

  const userId = 1047;
  let movementCount = 0;

  const makeAccount = (overrides: Partial<Account> = {}): Account =>
    ({
      id: 1005,
      userId,
      name: 'Nubank',
      type: AccountType.CHECKING,
      initialBalance: new Decimal('1000.00'),
      initialDate: '2026-08-20',
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      ...overrides,
    }) as Account;

  beforeEach(async () => {
    accountsRepo = {
      create: jest.fn((data: Partial<Account>): Account => data as Account),
      save: jest.fn((data: Account): Promise<Account> =>
        Promise.resolve({ ...data, id: data.id ?? 'acc-novo' }),
      ),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      softRemove: jest.fn(),
    };
    // countMovements usa query builder: precisa casar a conta nos DOIS
    // lados (origem e destino), então não dá para ser um count por
    // critério simples.
    movementCount = 0;
    transactionsRepo = {
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: jest.fn(() => Promise.resolve(movementCount)),
      })),
    };
    balances = {
      getBalance: jest
        .fn()
        .mockResolvedValue({ currentBalance: new Decimal('0.00') }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AccountsService,
        { provide: getRepositoryToken(Account), useValue: accountsRepo },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        { provide: AccountBalanceService, useValue: balances },
        { provide: RecurrencesService, useValue: recurrencesFake() },
      ],
    }).compile();

    service = moduleRef.get(AccountsService);
  });

  it('cria a conta com o saldo inicial em Decimal, aceitando negativo', async () => {
    const account = await service.create(userId, {
      name: 'Itaú',
      type: AccountType.CHECKING,
      initialBalance: '-320.55',
      initialDate: '2026-08-20',
    });

    // Cheque especial é fato do mundo: proibir o sinal só faria a pessoa
    // mentir no cadastro.
    expect(account.initialBalance.toFixed(2)).toBe('-320.55');
    expect(account.initialDate).toBe('2026-08-20');
  });

  it('recusa nome repetido, e manda desarquivar quando a conflitante está arquivada', async () => {
    accountsRepo.findOne.mockResolvedValueOnce(
      makeAccount({ archivedAt: new Date('2026-07-01T00:00:00.000Z') }),
    );

    await expect(
      service.create(userId, {
        name: 'Nubank',
        type: AccountType.CHECKING,
        initialBalance: '10.00',
        initialDate: '2026-08-20',
      }),
    ).rejects.toThrow(/Desarquive-a/);
  });

  /**
   * ESTE BLOCO NÃO USA O MOCK DO `beforeEach`, e a diferença é o teste
   * inteiro.
   *
   * Aqui existia um teste com este mesmo nome que mandava
   * `findOne.mockResolvedValueOnce(null)` e depois verificava que deu 404.
   * Ele passava porque o mock devolvia o que mandaram devolver — passaria
   * IGUAL se o service nunca tivesse filtrado por `userId`. Nome de
   * garantia, conteúdo nenhum.
   *
   * O fake abaixo APLICA o `where`: as contas dos dois usuários estão na
   * lista, e só o filtro decide qual volta. Mutação que prova que não é
   * vazio: tirar `userId` do `where` de `AccountsService.findOne` derruba
   * os testes deste bloco.
   */
  describe('isolamento por usuário', () => {
    const OUTRO = 2047;

    const daVitima = makeAccount({ id: 1005, userId, name: 'Nubank' });
    const doOutro = makeAccount({
      id: 1006,
      userId: OUTRO,
      name: 'Itaú do outro',
    });

    let isolado: AccountsService;

    beforeEach(async () => {
      const repo = inMemoryRepository<Account>([daVitima, doOutro]);
      const moduleRef = await Test.createTestingModule({
        providers: [
          AccountsService,
          { provide: getRepositoryToken(Account), useValue: repo },
          {
            provide: getRepositoryToken(Transaction),
            useValue: transactionsRepo,
          },
          { provide: AccountBalanceService, useValue: balances },
          { provide: RecurrencesService, useValue: recurrencesFake() },
        ],
      }).compile();
      isolado = moduleRef.get(AccountsService);
    });

    it('404 ao pedir conta de outro usuário pelo id', async () => {
      await expect(isolado.findOne(doOutro.id, userId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('encontra a própria conta — o filtro não é "recusa tudo"', async () => {
      // Sem este, o teste acima passaria com um service quebrado que
      // nunca acha nada.
      await expect(isolado.findOne(daVitima.id, userId)).resolves.toMatchObject(
        { id: 1005, userId },
      );
    });

    it('a listagem não vaza conta de outro usuário', async () => {
      const listadas = await isolado.findAll(userId, true);

      expect(listadas.map((a) => a.id)).toEqual([1005]);
    });

    it('404 ao arquivar, atualizar e excluir conta alheia', async () => {
      // As três passam por findOne: se o filtro cair, caem juntas.
      await expect(isolado.archive(doOutro.id, userId)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        isolado.update(doOutro.id, userId, { name: 'sequestrada' }),
      ).rejects.toThrow(NotFoundException);
      await expect(isolado.remove(doOutro.id, userId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('saldo inicial só é reescrito enquanto não há lançamento', () => {
    it('aceita corrigir o saldo inicial de uma conta ainda vazia', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(makeAccount());
      movementCount = 0;

      const updated = await service.update(1005, userId, {
        initialBalance: '2540.75',
        initialDate: '2026-08-19',
      });

      expect(updated.initialBalance.toFixed(2)).toBe('2540.75');
      expect(updated.initialDate).toBe('2026-08-19');
    });

    it('recusa com 409 quando a conta já tem lançamento, apontando o ajuste', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(makeAccount());
      movementCount = 7;

      await expect(
        service.update(1005, userId, { initialBalance: '2540.75' }),
      ).rejects.toThrow(/lance um ajuste/);
    });

    it('renomear segue liberado mesmo com lançamentos', async () => {
      accountsRepo.findOne
        .mockResolvedValueOnce(makeAccount())
        .mockResolvedValueOnce(null); // nome livre
      movementCount = 7;

      const updated = await service.update(1005, userId, {
        name: 'Nubank (conta salário)',
      });

      expect(updated.name).toBe('Nubank (conta salário)');
      // Não chegou a consultar transações: sem mexer no saldo inicial, a
      // contagem é irrelevante.
      expect(transactionsRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('arquivamento', () => {
    it('arquivar guarda o instante e é idempotente', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(makeAccount());
      const arquivada = await service.archive(1005, userId);
      expect(arquivada.archivedAt).toBeInstanceOf(Date);

      const jaArquivada = makeAccount({
        archivedAt: new Date('2026-07-01T00:00:00.000Z'),
      });
      accountsRepo.findOne.mockResolvedValueOnce(jaArquivada);
      accountsRepo.save.mockClear();

      const denovo = await service.archive(1005, userId);
      expect(denovo.archivedAt).toEqual(jaArquivada.archivedAt);
      expect(accountsRepo.save).not.toHaveBeenCalled();
    });

    it('recusa arquivar conta com saldo, mandando transferir antes', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(makeAccount());
      balances.getBalance.mockResolvedValueOnce({
        currentBalance: new Decimal('742.10'),
      });

      // Conta arquivada sai do consolidado: arquivar com dinheiro dentro
      // faria o número herói encolher sem nada ter sido gasto.
      await expect(service.archive(1005, userId)).rejects.toThrow(
        /Transfira o saldo/,
      );
      expect(accountsRepo.save).not.toHaveBeenCalled();
    });

    it('recusa arquivar conta no vermelho', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(makeAccount());
      balances.getBalance.mockResolvedValueOnce({
        currentBalance: new Decimal('-80.00'),
      });

      // Esconder dívida pendente do consolidado deixaria o total otimista.
      await expect(service.archive(1005, userId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('desarquivar nunca depende de o nome estar livre', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(
        makeAccount({ archivedAt: new Date('2026-07-01T00:00:00.000Z') }),
      );

      const ativa = await service.unarchive(1005, userId);

      expect(ativa.archivedAt).toBeNull();
      // Uma única leitura: a do próprio registro. Nenhuma checagem de
      // colisão — o nome ficou reservado o tempo todo.
      expect(accountsRepo.findOne).toHaveBeenCalledTimes(1);
    });
  });

  describe('exclusão', () => {
    it('recusa com 409 quando há lançamento, sugerindo arquivar', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(makeAccount());
      movementCount = 3;

      await expect(service.remove(1005, userId)).rejects.toThrow(
        ConflictException,
      );
      expect(accountsRepo.softRemove).not.toHaveBeenCalled();
    });

    it('exclui pela entity carregada, e não por critério', async () => {
      const account = makeAccount();
      accountsRepo.findOne.mockResolvedValueOnce(account);
      movementCount = 0;

      await service.remove(1005, userId);

      expect(accountsRepo.softRemove).toHaveBeenCalledWith(account);
    });
  });

  describe('cartão de crédito', () => {
    const cartao = (overrides: Partial<Account> = {}): Account =>
      makeAccount({
        name: 'Nubank Cartão',
        type: AccountType.CREDIT_CARD,
        closingDay: 25,
        dueDay: 5,
        ...overrides,
      });

    it('exige closingDay e dueDay ao criar um cartão', async () => {
      await expect(
        service.create(userId, {
          name: 'Nubank Cartão',
          type: AccountType.CREDIT_CARD,
          initialBalance: '0.00',
          initialDate: '2026-08-20',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('RECUSA closingDay em conta que não é cartão', async () => {
      await expect(
        service.create(userId, {
          name: 'Nubank',
          type: AccountType.CHECKING,
          initialBalance: '0.00',
          initialDate: '2026-08-20',
          closingDay: 25,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('grava os dois dias quando o tipo é cartão', async () => {
      const criada = await service.create(userId, {
        name: 'Nubank Cartão',
        type: AccountType.CREDIT_CARD,
        initialBalance: '0.00',
        initialDate: '2026-08-20',
        closingDay: 25,
        dueDay: 5,
      });

      expect(criada.closingDay).toBe(25);
      expect(criada.dueDay).toBe(5);
    });

    it('não avisa nada quando a regra de fechamento não mudou', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao());

      const atualizada = await service.update(1005, userId, {
        name: 'Nubank Roxinho',
      });

      expect(atualizada.closingRuleChangeWarning).toBeUndefined();
    });

    /**
     * O ponto em que o usuário se engana: muda o dia esperando que as
     * faturas antigas se reorganizem. O silêncio pareceria confirmação.
     */
    it('avisa que a mudança do fechamento NÃO reatribui o passado', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao());
      movementCount = 8;

      const atualizada = await service.update(1005, userId, {
        closingDay: 20,
      });

      expect(atualizada.closingDay).toBe(20);
      expect(atualizada.closingRuleChangeWarning).toContain('25 -> 20');
      expect(atualizada.closingRuleChangeWarning).toContain(
        'Os 8 lançamentos que já existem',
      );
      expect(atualizada.closingRuleChangeWarning).toContain('PRÓXIMAS');
      expect(atualizada.closingRuleChangeWarning).toContain(
        'NÃO foram reatribuídos',
      );
    });

    it('avisa também quando só o vencimento muda', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao());
      movementCount = 0;

      const atualizada = await service.update(1005, userId, { dueDay: 12 });

      expect(atualizada.closingRuleChangeWarning).toContain('5 -> 12');
      expect(atualizada.closingRuleChangeWarning).toContain(
        'não havia fatura a preservar',
      );
    });

    it('a mensagem de arquivar manda PAGAR a fatura, não transferir saldo', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(cartao());
      balances.getBalance.mockResolvedValueOnce({
        currentBalance: new Decimal('-1170.00'),
      });

      await expect(service.archive(1005, userId)).rejects.toThrow(
        /Pague a fatura em aberto/,
      );
    });

    it('conta de caixa continua mandando transferir o saldo', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(makeAccount());
      balances.getBalance.mockResolvedValueOnce({
        currentBalance: new Decimal('500.00'),
      });

      await expect(service.archive(1005, userId)).rejects.toThrow(
        /Transfira o saldo/,
      );
    });
  });

  /**
   * ⚠️ ARQUIVAR SUSPENDE AS REGRAS NA HORA, e o aviso é a única coisa que
   * conta isso a quem arquivou.
   *
   * Defeito visto MEDINDO A TELA em 10/09/2026: a resposta dizia "1 regra
   * para de gerar" — no presente — e a regra continuava marcada como ativa,
   * suspendendo-se só quando o horizonte precisasse avançar, o que pode
   * levar até um mês. A resposta contradizia o estado que ela descrevia.
   */
  describe('arquivar conta com regra de recorrência', () => {
    it('suspende as regras e diz quantas pararam', async () => {
      const recurrences = recurrencesFake();
      (recurrences.suspendByAccount as jest.Mock).mockResolvedValue(2);

      const moduleRef = await Test.createTestingModule({
        providers: [
          AccountsService,
          { provide: getRepositoryToken(Account), useValue: accountsRepo },
          {
            provide: getRepositoryToken(Transaction),
            useValue: transactionsRepo,
          },
          { provide: AccountBalanceService, useValue: balances },
          { provide: RecurrencesService, useValue: recurrences },
        ],
      }).compile();
      const local = moduleRef.get(AccountsService);

      const alvo = makeAccount();
      accountsRepo.findOne.mockResolvedValue(alvo);

      const arquivada = (await local.archive(alvo.id, userId)) as unknown as {
        recurrenceSuspensionWarning?: string;
      };

      // SUSPENDE, não apenas conta: é o que torna o estado verdadeiro no
      // instante em que a resposta o descreve.
      expect(recurrences.suspendByAccount).toHaveBeenCalledWith(
        userId,
        alvo.id,
        alvo.name,
      );
      expect(arquivada.recurrenceSuspensionWarning).toContain('2 regras');
      expect(arquivada.recurrenceSuspensionWarning).toContain('Desarquive');
    });

    it('sem regra nenhuma, não inventa aviso', async () => {
      const alvo = makeAccount();
      accountsRepo.findOne.mockResolvedValue(alvo);

      const arquivada = (await service.archive(alvo.id, userId)) as unknown as {
        recurrenceSuspensionWarning?: string;
      };

      expect(arquivada.recurrenceSuspensionWarning).toBeUndefined();
    });
  });
});
