import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AccountBalanceService } from './account-balance.service';
import { Account, AccountType } from './entities/account.entity';

interface RawRow {
  id: number;
  name: string;
  type: AccountType;
  initialBalance: string;
  initialDate: string;
  archivedAt: Date | null;
  closingDay: number | null;
  dueDay: number | null;
  paidIncome: string;
  paidExpense: string;
  transfersIn: string;
  transfersOut: string;
  disregardedNet: string;
  disregardedCount: string;
}

describe('AccountBalanceService', () => {
  let service: AccountBalanceService;
  let rows: RawRow[];
  let qb: Record<string, jest.Mock>;
  const selects: string[] = [];
  /**
   * SQL por APELIDO. Passou a existir quando o limite do cartão trouxe um
   * `SUM(...) FILTER (WHERE t.kind = 'INCOME' ...)` que NÃO é o do saldo:
   * procurar pelo predicado passou a casar dois selects, e o `find` devolvia
   * o primeiro. O apelido é o que identifica cada agregado sem ambiguidade.
   */
  const selectByAlias = new Map<string, string>();
  const wheres: string[] = [];

  const userId = 1047;

  const row = (overrides: Partial<RawRow> = {}): RawRow => ({
    id: 1005,
    name: 'Nubank',
    type: AccountType.CHECKING,
    initialBalance: '1000.00',
    initialDate: '2026-08-01',
    archivedAt: null,
    closingDay: null,
    dueDay: null,
    paidIncome: '0',
    paidExpense: '0',
    transfersIn: '0',
    transfersOut: '0',
    disregardedNet: '0',
    disregardedCount: '0',
    ...overrides,
  });

  beforeEach(async () => {
    rows = [row()];
    selects.length = 0;
    selectByAlias.clear();
    wheres.length = 0;

    const chain = (fn: string) =>
      jest.fn((...args: unknown[]) => {
        if (fn === 'select' || fn === 'addSelect') {
          selects.push(String(args[0]));
          const alias = args[1];
          if (typeof alias === 'string') {
            selectByAlias.set(alias, String(args[0]));
          }
        }
        if (fn === 'where' || fn === 'andWhere') wheres.push(String(args[0]));
        return qb;
      });

    qb = {
      leftJoin: chain('leftJoin'),
      select: chain('select'),
      addSelect: chain('addSelect'),
      where: chain('where'),
      andWhere: chain('andWhere'),
      groupBy: chain('groupBy'),
      addGroupBy: chain('addGroupBy'),
      orderBy: chain('orderBy'),
      getRawMany: jest.fn(() => Promise.resolve(rows)),
    };

    const accountsRepo = { createQueryBuilder: jest.fn(() => qb) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AccountBalanceService,
        { provide: getRepositoryToken(Account), useValue: accountsRepo },
      ],
    }).compile();

    service = moduleRef.get(AccountBalanceService);
  });

  it('deriva o saldo como inicial + receitas pagas - despesas pagas', async () => {
    rows = [row({ paidIncome: '4800.00', paidExpense: '3120.40' })];

    const [balance] = await service.getBalances(userId);

    expect(balance.currentBalance.toFixed(2)).toBe('2679.60');
    // As parcelas que formam o número saem na resposta: quando ele parecer
    // errado, não é preciso refazer a conta pela lista de lançamentos.
    expect(balance.initialBalance.toFixed(2)).toBe('1000.00');
    expect(balance.paidIncome.toFixed(2)).toBe('4800.00');
    expect(balance.paidExpense.toFixed(2)).toBe('3120.40');
  });

  it('soma em Decimal, nunca em float', async () => {
    rows = [
      row({
        initialBalance: '0.00',
        paidIncome: '0.10',
        paidExpense: '0.20',
      }),
    ];

    const [balance] = await service.getBalances(userId);

    // Em float, 0.10 - 0.20 daria -0.09999999999999998.
    expect(balance.currentBalance.toFixed(2)).toBe('-0.10');
  });

  it('aceita saldo inicial negativo (cheque especial)', async () => {
    rows = [row({ initialBalance: '-320.55', paidIncome: '100.00' })];

    const [balance] = await service.getBalances(userId);

    expect(balance.currentBalance.toFixed(2)).toBe('-220.55');
  });

  it('reporta o que ficou fora por ser anterior ao saldo inicial', async () => {
    rows = [row({ disregardedCount: '2', disregardedNet: '-45.90' })];

    const [balance] = await service.getBalances(userId);

    // A diferença nunca é silenciosa: se houver lançamento pago antes do
    // saldo inicial, a resposta diz quanto e quantos. A correção certa é um
    // lançamento de ajuste, não mexer no initialDate.
    expect(balance.disregardedBeforeInitialDate.count).toBe(2);
    expect(balance.disregardedBeforeInitialDate.net.toFixed(2)).toBe('-45.90');
  });

  it('só conta lançamento PAGO, e a partir da data do saldo inicial', async () => {
    await service.getBalances(userId);

    const income = selectByAlias.get('paidIncome');
    expect(income).toContain("t.status = 'PAID'");
    expect(income).toContain('t."paidAt"::date >= a."initialDate"');
    // PENDING é dinheiro que ainda não se moveu, e CANCELED nunca é
    // dinheiro: nenhum dos dois pode entrar no saldo de caixa.
    expect(selects.join(' ')).not.toContain('PENDING');
  });

  it('soma transferência recebida e subtrai a enviada', async () => {
    rows = [
      row({
        initialBalance: '1000.00',
        transfersIn: '500.00',
        transfersOut: '200.00',
      }),
    ];

    const [balance] = await service.getBalances(userId);

    expect(balance.currentBalance.toFixed(2)).toBe('1300.00');
    expect(balance.transfersIn.toFixed(2)).toBe('500.00');
    expect(balance.transfersOut.toFixed(2)).toBe('200.00');
  });

  it('junta contra a relação derivada, e não com dois joins na mesma tabela', async () => {
    await service.getBalances(userId);

    // Dois leftJoin sobre `transactions` — um por accountId, outro por
    // destinationAccountId — fariam produto cartesiano e multiplicariam
    // todo SUM. O UNION ALL espelha a transferência no destino sem
    // duplicar as linhas de receita e despesa.
    const [source] = qb.leftJoin.mock.calls[0] as [string];
    expect(source).toContain('UNION ALL');
    expect(source).toContain("'TRANSFER_IN'");
    expect(qb.leftJoin).toHaveBeenCalledTimes(1);
  });

  it('a transferência anterior ao saldo inicial entra no que ficou de fora, com o sinal certo', async () => {
    rows = [row({ disregardedCount: '1', disregardedNet: '300.00' })];

    const [balance] = await service.getBalances(userId);

    expect(balance.disregardedBeforeInitialDate.net.toFixed(2)).toBe('300.00');
    const disregarded = selects.find((s) => s.includes('CASE WHEN'));
    // TRANSFER_IN soma junto com INCOME; TRANSFER (saída) subtrai.
    expect(disregarded).toContain("t.kind IN ('INCOME', 'TRANSFER_IN')");
  });

  it('esconde as arquivadas por default e as inclui sob demanda', async () => {
    await service.getBalances(userId);
    expect(wheres).toContain('a."archivedAt" IS NULL');

    wheres.length = 0;
    await service.getBalances(userId, true);
    expect(wheres).not.toContain('a."archivedAt" IS NULL');
  });

  it('o consolidado soma as contas ativas e ignora as arquivadas', async () => {
    rows = [
      row({ id: 1005, paidIncome: '500.00' }),
      row({ id: 1006, initialBalance: '250.25', paidExpense: '50.25' }),
    ];

    const summary = await service.getSummary(userId);

    expect(summary.totalBalance.toFixed(2)).toBe('1700.00');
    expect(summary.accountCount).toBe(2);
    // Chamou sem includeArchived: o "quanto eu tenho agora" é das contas em
    // uso, e conta arquivada é conta que o dono declarou fora do caixa.
    expect(wheres).toContain('a."archivedAt" IS NULL');
  });

  describe('cartão de crédito no consolidado', () => {
    const cartao = (overrides: Partial<RawRow> = {}): RawRow =>
      row({
        id: 1024,
        name: 'Nubank Cartão',
        type: AccountType.CREDIT_CARD,
        closingDay: 25,
        dueDay: 5,
        initialBalance: '0.00',
        ...overrides,
      });

    /**
     * O ponto do bloco: somar dívida em `totalBalance` transformaria
     * "quanto eu tenho agora" em patrimônio líquido, em silêncio.
     */
    it('a dívida do cartão NÃO entra no totalBalance', async () => {
      rows = [
        row({ id: 1005, initialBalance: '5000.00' }),
        cartao({ paidExpense: '1200.00' }),
      ];

      const summary = await service.getSummary(userId);

      expect(summary.totalBalance.toFixed(2)).toBe('5000.00');
      expect(summary.accountCount).toBe(1);
    });

    it('a dívida sai ao lado e POSITIVA', async () => {
      rows = [
        row({ id: 1005, initialBalance: '5000.00' }),
        cartao({ paidExpense: '1200.00' }),
      ];

      const summary = await service.getSummary(userId);

      expect(summary.creditCardDebt.toFixed(2)).toBe('1200.00');
      expect(summary.creditCardCount).toBe(1);
    });

    it('fatura paga zera a dívida sem mexer no total de caixa', async () => {
      rows = [
        row({ id: 1005, initialBalance: '5000.00', paidExpense: '0' }),
        cartao({ paidExpense: '1200.00', transfersIn: '1200.00' }),
      ];

      const summary = await service.getSummary(userId);

      expect(summary.creditCardDebt.toFixed(2)).toBe('0.00');
      expect(summary.totalBalance.toFixed(2)).toBe('5000.00');
    });

    it('sem cartão nenhum, o total continua sendo o que sempre foi', async () => {
      rows = [
        row({ id: 1005, paidIncome: '500.00' }),
        row({ id: 1006, initialBalance: '250.25', paidExpense: '50.25' }),
      ];

      const summary = await service.getSummary(userId);

      expect(summary.totalBalance.toFixed(2)).toBe('1700.00');
      expect(summary.accountCount).toBe(2);
      expect(summary.creditCardDebt.toFixed(2)).toBe('0.00');
      expect(summary.creditCardCount).toBe(0);
    });

    it('o saldo do cartão sai negativo na listagem, com os dias do ciclo', async () => {
      rows = [cartao({ paidExpense: '1200.00' })];

      const [saldo] = await service.getBalances(userId);

      expect(saldo.currentBalance.toFixed(2)).toBe('-1200.00');
      expect(saldo.closingDay).toBe(25);
      expect(saldo.dueDay).toBe(5);
    });
  });
});
