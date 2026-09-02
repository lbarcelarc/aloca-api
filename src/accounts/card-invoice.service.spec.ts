import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { CardInvoiceService } from './card-invoice.service';
import { committedOf } from './utils/card-limit.util';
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

  const userId = 1047;
  const cartao = {
    id: 1024,
    userId,
    name: 'Nubank Cartão',
    type: AccountType.CREDIT_CARD,
    closingDay: 25,
    dueDay: 5,
  } as Account;

  const linha = (overrides: Partial<Transaction>): Transaction =>
    ({
      id: 1045,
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
      linha({ id: 1002, amount: new Decimal('300.00') }),
      linha({ id: 1019, amount: new Decimal('200.00') }),
      linha({
        id: 1023,
        type: TransactionKind.INCOME,
        amount: new Decimal('80.00'),
        description: 'Estorno',
      }),
      linha({
        id: 1034,
        type: TransactionKind.TRANSFER,
        amount: new Decimal('120.00'),
        accountId: 1021,
        destinationAccountId: cartao.id,
        categoryNameSnapshot: null,
      }),
    ]);

    const fatura = await service.getInvoice(1024, userId, '2026-10');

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
        id: 1034,
        type: TransactionKind.TRANSFER,
        status: TransactionStatus.PENDING,
        amount: new Decimal('300.00'),
        accountId: 1021,
        destinationAccountId: cartao.id,
        categoryNameSnapshot: null,
      }),
    ]);

    const fatura = await service.getInvoice(1024, userId, '2026-10');

    expect(fatura.paid.toFixed(2)).toBe('0.00');
    expect(fatura.remaining.toFixed(2)).toBe('300.00');
  });

  it('CANCELED nunca entra', async () => {
    transactionsRepo.find.mockResolvedValue([
      linha({ amount: new Decimal('300.00') }),
      linha({
        id: 1048,
        status: TransactionStatus.CANCELED,
        amount: new Decimal('999.00'),
      }),
    ]);

    const fatura = await service.getInvoice(1024, userId, '2026-10');

    expect(fatura.total.toFixed(2)).toBe('300.00');
    expect(fatura.items).toHaveLength(1);
  });

  it('ignora lançamento de outra conta que tenha a mesma competência', async () => {
    transactionsRepo.find.mockResolvedValue([
      linha({ amount: new Decimal('300.00') }),
      linha({
        id: 1044,
        accountId: 1008,
        amount: new Decimal('50.00'),
      }),
    ]);

    const fatura = await service.getInvoice(1024, userId, '2026-10');

    expect(fatura.total.toFixed(2)).toBe('300.00');
  });

  /**
   * A convenção viaja com o dado: sem isso a tela teria que inferir se
   * "outubro" é o mês que fecha ou o que vence, e a inferência errada
   * mostra um mês de gastos no lugar de outro.
   */
  it('devolve o ciclo e a convenção no payload', async () => {
    const fatura = await service.getInvoice(1024, userId, '2026-10');

    expect(fatura.referenceMonth).toBe('2026-10-01');
    expect(fatura.closingDate).toBe('2026-09-25');
    expect(fatura.dueDate).toBe('2026-10-05');
    expect(fatura.convention.identifiedBy).toContain('VENCE');
    expect(fatura.convention.closingRule).toContain('inclusivo');
    expect(fatura.convention.isNot).toContain('fecha');
  });

  it('aceita YYYY-MM e YYYY-MM-DD, e recusa o resto', async () => {
    await expect(
      service.getInvoice(1024, userId, '2026-10-31'),
    ).resolves.toHaveProperty('referenceMonth', '2026-10-01');
    await expect(service.getInvoice(1024, userId, 'outubro')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('recusa conta que não é cartão', async () => {
    accounts.findOne.mockResolvedValue({
      ...cartao,
      type: AccountType.CHECKING,
      name: 'Nubank',
    });

    await expect(service.getInvoice(1005, userId, '2026-10')).rejects.toThrow(
      /não é um cartão de crédito/,
    );
    await expect(service.listMonths(1005, userId)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('a data da compra sai no item, não a competência', async () => {
    transactionsRepo.find.mockResolvedValue([linha({})]);

    const fatura = await service.getInvoice(1024, userId, '2026-10');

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

    const fatura = await service.getInvoice(1024, userId, '2026-10');

    expect(fatura.dueDate).toBe('2026-10-05');
  });

  it('fatura vazia cai na regra atual, que é o caso da fatura futura', async () => {
    transactionsRepo.find.mockResolvedValue([]);

    const fatura = await service.getInvoice(1024, userId, '2027-06');

    expect(fatura.dueDate).toBe('2027-06-05');
    expect(fatura.total.toFixed(2)).toBe('0.00');
    expect(fatura.closed).toBe(false);
  });
});

/**
 * A PROPRIEDADE QUE LIGA A BARRA DE LIMITE À TELA DE FATURAS.
 *
 * `committedOf` replica a soma dos `remaining` de todas as faturas do cartão
 * — e "replica" é a palavra perigosa: são DUAS implementações da mesma regra,
 * em módulos diferentes, e nada além deste arquivo impede que uma mude sem a
 * outra. O dia em que divergirem, a Início dirá 60% de limite usado enquanto
 * a soma das faturas na tela ao lado dá outro número, e nenhuma das duas
 * telas terá como acusar.
 *
 * Por isso o teste não repete a fórmula: ele roda o `CardInvoiceService` DE
 * VERDADE sobre as mesmas linhas, mês a mês, soma o que ele devolve, e exige
 * igualdade. Reescrever a conta aqui provaria só que eu sei somar.
 *
 * As duas assimetrias que a fatura tem de propósito estão dentro do exercício,
 * e não em nota de rodapé: compra PENDING conta, pagamento PENDING não.
 */
describe('committedOf casa com a soma dos remaining das faturas', () => {
  const userId = 1047;
  const cartao = {
    id: 1024,
    userId,
    name: 'Nubank Cartão',
    type: AccountType.CREDIT_CARD,
    closingDay: 25,
    dueDay: 5,
  } as Account;

  const linha = (o: Partial<Transaction>): Transaction =>
    ({
      id: 1,
      userId,
      type: TransactionKind.EXPENSE,
      status: TransactionStatus.PAID,
      amount: new Decimal('100.00'),
      description: 'x',
      categoryNameSnapshot: 'x',
      accountId: cartao.id,
      destinationAccountId: null,
      competenceDate: '2026-10-01',
      dueDate: '2026-10-05',
      paidAt: new Date('2026-09-26T00:00:00.000Z'),
      installmentNumber: 1,
      installmentTotal: 1,
      ...o,
    }) as Transaction;

  /** Carteira que exercita todos os casos que a fórmula tem de cobrir. */
  const LINHAS: Transaction[] = [
    // fatura 09: compra paga e pagamento pago -> remaining 0
    linha({
      id: 1,
      competenceDate: '2026-09-01',
      amount: new Decimal('800.00'),
    }),
    linha({
      id: 2,
      competenceDate: '2026-09-01',
      type: TransactionKind.TRANSFER,
      accountId: 9,
      destinationAccountId: cartao.id,
      amount: new Decimal('800.00'),
    }),
    // fatura 10: duas compras, uma PENDING (conta na fatura)
    linha({
      id: 3,
      competenceDate: '2026-10-01',
      amount: new Decimal('500.00'),
    }),
    linha({
      id: 4,
      competenceDate: '2026-10-01',
      amount: new Decimal('100.00'),
      status: TransactionStatus.PENDING,
    }),
    // fatura 10: pagamento PENDING — NÃO desconta
    linha({
      id: 5,
      competenceDate: '2026-10-01',
      type: TransactionKind.TRANSFER,
      accountId: 9,
      destinationAccountId: cartao.id,
      amount: new Decimal('300.00'),
      status: TransactionStatus.PENDING,
    }),
    // fatura 11: estorno maior que a compra -> remaining negativo
    linha({
      id: 6,
      competenceDate: '2026-11-01',
      amount: new Decimal('100.00'),
    }),
    linha({
      id: 7,
      competenceDate: '2026-11-01',
      type: TransactionKind.INCOME,
      amount: new Decimal('900.00'),
      description: 'Estorno',
    }),
    // fatura 12: cancelada não conta de lado nenhum
    linha({
      id: 8,
      competenceDate: '2026-12-01',
      amount: new Decimal('7000.00'),
      status: TransactionStatus.CANCELED,
    }),
  ];

  const MESES = ['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'];

  it('as duas contas dão o mesmo número', async () => {
    const transactionsRepo = {
      find: jest.fn(({ where }: { where: { competenceDate: string } }) =>
        Promise.resolve(
          LINHAS.filter((t) => t.competenceDate === where.competenceDate),
        ),
      ),
      createQueryBuilder: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        CardInvoiceService,
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        {
          provide: AccountsService,
          useValue: { findOne: jest.fn().mockResolvedValue(cartao) },
        },
      ],
    }).compile();
    const invoices = moduleRef.get(CardInvoiceService);

    let somaDosRemaining = new Decimal(0);
    for (const mes of MESES) {
      const fatura = await invoices.getInvoice(cartao.id, userId, mes);
      somaDosRemaining = somaDosRemaining.plus(fatura.remaining);
    }

    // As mesmas linhas, agregadas como o AccountBalanceService as agrega.
    const vivas = LINHAS.filter((t) => t.status !== TransactionStatus.CANCELED);
    const soma = (rows: Transaction[]) =>
      rows.reduce((acc, t) => acc.plus(t.amount), new Decimal(0));
    const comprometido = committedOf({
      initialBalance: new Decimal(0),
      purchases: soma(
        vivas.filter(
          (t) =>
            t.type === TransactionKind.EXPENSE && t.accountId === cartao.id,
        ),
      ),
      refunds: soma(
        vivas.filter(
          (t) => t.type === TransactionKind.INCOME && t.accountId === cartao.id,
        ),
      ),
      payments: soma(
        vivas.filter(
          (t) =>
            t.type === TransactionKind.TRANSFER &&
            t.destinationAccountId === cartao.id &&
            t.status === TransactionStatus.PAID,
        ),
      ),
    });

    expect(comprometido.toFixed(2)).toBe(somaDosRemaining.toFixed(2));
    // Ancorado num número, para a igualdade não poder ser satisfeita por
    // dois zeros: 500 + 100 (pendente conta) + 100 - 900 (estorno) = -200.
    expect(comprometido.toFixed(2)).toBe('-200.00');
  });
});
