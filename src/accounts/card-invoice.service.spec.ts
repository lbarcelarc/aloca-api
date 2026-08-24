import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { CardInvoiceService } from './card-invoice.service';
import { AccountsService } from './accounts.service';
import { Account, AccountType } from './entities/account.entity';
import {
  Transaction,
  TransactionKind,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';

describe('CardInvoiceService', () => {
  let service: CardInvoiceService;
  let transactionsRepo: { find: jest.Mock; createQueryBuilder: jest.Mock };
  let accounts: { findOne: jest.Mock };

  const userId = 'user-1';
  const cartao = {
    id: 'card-1',
    userId,
    name: 'Nubank Cartão',
    type: AccountType.CREDIT_CARD,
    closingDay: 25,
    dueDay: 5,
  } as Account;

  const linha = (overrides: Partial<Transaction>): Transaction =>
    ({
      id: 'tx-1',
      userId,
      type: TransactionKind.EXPENSE,
      status: TransactionStatus.PAID,
      amount: new Decimal('100.00'),
      description: 'Mercado',
      categoryNameSnapshot: 'Mercado',
      accountId: cartao.id,
      destinationAccountId: null,
      competenceDate: '2026-10-01',
      dueDate: '2026-10-05',
      paidAt: new Date('2026-08-26T00:00:00.000Z'),
      installmentNumber: 1,
      installmentTotal: 1,
      ...overrides,
    }) as Transaction;

  beforeEach(async () => {
    transactionsRepo = {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getRawMany: jest
          .fn()
          .mockResolvedValue([{ competenceDate: '2026-10-01' }]),
      })),
    };
    accounts = { findOne: jest.fn().mockResolvedValue(cartao) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CardInvoiceService,
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        { provide: AccountsService, useValue: accounts },
      ],
    }).compile();

    service = moduleRef.get(CardInvoiceService);
  });

  it('soma compras, subtrai estornos e desconta o que já foi pago', async () => {
    transactionsRepo.find.mockResolvedValue([
      linha({ id: 'a', amount: new Decimal('300.00') }),
      linha({ id: 'b', amount: new Decimal('200.00') }),
      linha({
        id: 'c',
        type: TransactionKind.INCOME,
        amount: new Decimal('80.00'),
        description: 'Estorno',
      }),
      linha({
        id: 'd',
        type: TransactionKind.TRANSFER,
        amount: new Decimal('120.00'),
        accountId: 'banco-1',
        destinationAccountId: cartao.id,
        categoryNameSnapshot: null,
      }),
    ]);

    const fatura = await service.getInvoice('card-1', userId, '2026-10');

    expect(fatura.purchases.toFixed(2)).toBe('500.00');
    expect(fatura.refunds.toFixed(2)).toBe('80.00');
    expect(fatura.total.toFixed(2)).toBe('420.00');
    expect(fatura.paid.toFixed(2)).toBe('120.00');
    expect(fatura.remaining.toFixed(2)).toBe('300.00');
  });

  it('pagamento PENDENTE não conta como pago', async () => {
    transactionsRepo.find.mockResolvedValue([
      linha({ amount: new Decimal('300.00') }),
      linha({
        id: 'd',
        type: TransactionKind.TRANSFER,
        status: TransactionStatus.PENDING,
        amount: new Decimal('300.00'),
        accountId: 'banco-1',
        destinationAccountId: cartao.id,
        categoryNameSnapshot: null,
      }),
    ]);

    const fatura = await service.getInvoice('card-1', userId, '2026-10');

    expect(fatura.paid.toFixed(2)).toBe('0.00');
    expect(fatura.remaining.toFixed(2)).toBe('300.00');
  });

  it('CANCELED nunca entra', async () => {
    transactionsRepo.find.mockResolvedValue([
      linha({ amount: new Decimal('300.00') }),
      linha({
        id: 'x',
        status: TransactionStatus.CANCELED,
        amount: new Decimal('999.00'),
      }),
    ]);

    const fatura = await service.getInvoice('card-1', userId, '2026-10');

    expect(fatura.total.toFixed(2)).toBe('300.00');
    expect(fatura.items).toHaveLength(1);
  });

  it('ignora lançamento de outra conta que tenha a mesma competência', async () => {
    transactionsRepo.find.mockResolvedValue([
      linha({ amount: new Decimal('300.00') }),
      linha({
        id: 'outra',
        accountId: 'acc-outra',
        amount: new Decimal('50.00'),
      }),
    ]);

    const fatura = await service.getInvoice('card-1', userId, '2026-10');

    expect(fatura.total.toFixed(2)).toBe('300.00');
  });

  /**
   * A convenção viaja com o dado: sem isso a tela teria que inferir se
   * "outubro" é o mês que fecha ou o que vence, e a inferência errada
   * mostra um mês de gastos no lugar de outro.
   */
  it('devolve o ciclo e a convenção no payload', async () => {
    const fatura = await service.getInvoice('card-1', userId, '2026-10');

    expect(fatura.referenceMonth).toBe('2026-10-01');
    expect(fatura.closingDate).toBe('2026-09-25');
    expect(fatura.dueDate).toBe('2026-10-05');
    expect(fatura.convention.identifiedBy).toContain('VENCE');
    expect(fatura.convention.closingRule).toContain('inclusivo');
    expect(fatura.convention.isNot).toContain('fecha');
  });

  it('aceita YYYY-MM e YYYY-MM-DD, e recusa o resto', async () => {
    await expect(
      service.getInvoice('card-1', userId, '2026-10-31'),
    ).resolves.toHaveProperty('referenceMonth', '2026-10-01');
    await expect(
      service.getInvoice('card-1', userId, 'outubro'),
    ).rejects.toThrow(BadRequestException);
  });

  it('recusa conta que não é cartão', async () => {
    accounts.findOne.mockResolvedValue({
      ...cartao,
      type: AccountType.CHECKING,
      name: 'Nubank',
    });

    await expect(
      service.getInvoice('acc-1', userId, '2026-10'),
    ).rejects.toThrow(/não é um cartão de crédito/);
    await expect(service.listMonths('acc-1', userId)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('a data da compra sai no item, não a competência', async () => {
    transactionsRepo.find.mockResolvedValue([linha({})]);

    const fatura = await service.getInvoice('card-1', userId, '2026-10');

    expect(fatura.items[0].purchaseDate).toBe('2026-08-26');
  });

  /**
   * A regressão que o smoke test em Postgres real pegou: o vencimento
   * saía da regra ATUAL do cartão, então mudar o `dueDay` reescrevia o
   * cabeçalho de uma fatura que o dono já tinha visto e pago, enquanto as
   * compras dentro dela continuavam onde estavam.
   */
  it('o vencimento vem da LINHA, não da regra atual do cartão', async () => {
    accounts.findOne.mockResolvedValue({
      ...cartao,
      closingDay: 20,
      dueDay: 12,
    });
    transactionsRepo.find.mockResolvedValue([linha({ dueDate: '2026-10-05' })]);

    const fatura = await service.getInvoice('card-1', userId, '2026-10');

    expect(fatura.dueDate).toBe('2026-10-05');
  });

  it('fatura vazia cai na regra atual, que é o caso da fatura futura', async () => {
    transactionsRepo.find.mockResolvedValue([]);

    const fatura = await service.getInvoice('card-1', userId, '2027-06');

    expect(fatura.dueDate).toBe('2027-06-05');
    expect(fatura.total.toFixed(2)).toBe('0.00');
    expect(fatura.closed).toBe(false);
  });
});
