import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Account, AccountType, isCreditCard } from './entities/account.entity';
import {
  AccountDisregardedBefore,
  AccountWithBalance,
  AccountsBalanceSummary,
} from './dto/account-balance.dto';
import { buildLimitUsage, committedOf } from './utils/card-limit.util';

/**
 * Relação derivada de MOVIMENTOS, e não a tabela `transactions` direto.
 *
 * Receita e despesa afetam uma conta só e aparecem uma vez. Transferência
 * é UM registro que afeta DUAS contas, então aparece duas vezes: a linha
 * original (saída da origem, `kind = 'TRANSFER'`) e a linha espelhada
 * pelo UNION ALL (entrada no destino, `kind = 'TRANSFER_IN'`).
 *
 * Por que não dois `leftJoin` sobre `transactions` — um por `accountId`,
 * outro por `destinationAccountId`: dois joins contra a mesma tabela
 * fazem produto cartesiano entre as linhas casadas, e cada `SUM` sairia
 * multiplicado. O erro não apareceria em conta sem transferência, que é
 * o pior tipo de bug de dinheiro: correto na maioria dos casos.
 *
 * `m."userId" = a."userId"` é redundante (a conta já é do usuário) e fica
 * de propósito: é defesa em profundidade contra um `accountId` de outro
 * dono e ajuda o índice `ix_tx_user_destination_account`.
 */
const MOVEMENTS = `(
  SELECT "userId", "accountId", "type"::text AS kind, "amount", "status", "paidAt", "deletedAt"
    FROM "transactions"
  UNION ALL
  SELECT "userId", "destinationAccountId" AS "accountId", 'TRANSFER_IN' AS kind, "amount", "status", "paidAt", "deletedAt"
    FROM "transactions"
   WHERE "type" = 'TRANSFER'
)`;

const MOVEMENT_JOIN =
  't."accountId" = a.id AND t."userId" = a."userId" AND t."deletedAt" IS NULL';

interface BalanceRow {
  id: number;
  name: string;
  type: AccountType;
  initialBalance: string;
  initialDate: string | Date;
  archivedAt: Date | null;
  closingDay: number | null;
  dueDay: number | null;
  creditLimit: string | null;
  cardPurchases: string;
  cardRefunds: string;
  cardPayments: string;
  paidIncome: string;
  paidExpense: string;
  transfersIn: string;
  transfersOut: string;
  disregardedNet: string;
  disregardedCount: string;
}

/**
 * Saldo de caixa, sempre DERIVADO e nunca materializado.
 *
 * Mesma escolha do replay cronológico do portfólio, e pela mesma razão:
 * saldo guardado em coluna é um número que só está certo enquanto ninguém
 * editar o passado. Aqui ele é recalculado a cada leitura, então corrigir
 * o valor de um lançamento antigo conserta o saldo sozinho — não existe
 * "recalcular saldo" para alguém esquecer de rodar.
 *
 * A fórmula, por conta:
 *
 *     saldo = initialBalance
 *           + Σ receitas PAGAS       com paidAt >= initialDate
 *           + Σ transferências RECEBIDAS e pagas
 *           - Σ despesas PAGAS       com paidAt >= initialDate
 *           - Σ transferências ENVIADAS e pagas
 *
 * Três decisões embutidas, todas deliberadas:
 *
 * 1. **Só PAID.** PENDING é dinheiro que ainda não se moveu — contá-lo
 *    responderia "quanto eu vou ter", que é projeção de caixa e é outra
 *    pergunta. CANCELED nunca entra, como já vale no resumo mensal.
 * 2. **A data é `paidAt`**, não competência nem vencimento. Caixa é
 *    quando o dinheiro andou; competência é regime, e usá-la aqui faria a
 *    parcela de dezembro sair do saldo de agosto.
 * 3. **Comparação por DIA** (`paidAt::date >= initialDate`), porque o
 *    saldo inicial é declarado por data, não por instante. A conversão de
 *    `timestamptz` para `date` usa o fuso da sessão (UTC no servidor):
 *    pagamento tarde da noite pode cair no dia seguinte. Irrelevante para
 *    o `>=` do corte — só afetaria um lançamento pago no próprio dia do
 *    saldo inicial, que entra dos dois jeitos.
 *
 * Transferência não muda o total do usuário — só de onde ele está. É por
 * isso que ela entra aqui, no saldo POR CONTA, e fica fora de receita e
 * despesa em `GET /transactions/summary`.
 *
 * A agregação é UMA query com GROUP BY sobre a relação derivada
 * `MOVEMENTS`: o SUM sai do Postgres como string e entra direto em
 * Decimal. Somar em JS aqui significaria float, que é
 * proibido em valor monetário neste projeto.
 */
@Injectable()
export class AccountBalanceService {
  constructor(
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
  ) {}

  async getBalances(
    userId: number,
    includeArchived = false,
  ): Promise<AccountWithBalance[]> {
    const paidSince = `t.status = 'PAID' AND t."paidAt"::date >= a."initialDate"`;
    const paidBefore = `t.status = 'PAID' AND t."paidAt"::date < a."initialDate"`;

    const qb = this.accounts
      .createQueryBuilder('a')
      .leftJoin(MOVEMENTS, 't', MOVEMENT_JOIN)
      .select('a.id', 'id')
      .addSelect('a.name', 'name')
      .addSelect('a.type', 'type')
      .addSelect('a."initialBalance"', 'initialBalance')
      .addSelect('a."initialDate"', 'initialDate')
      .addSelect('a."archivedAt"', 'archivedAt')
      .addSelect('a."closingDay"', 'closingDay')
      .addSelect('a."dueDay"', 'dueDay')
      .addSelect('a."creditLimit"', 'creditLimit')
      // AS TRÊS PARCELAS DO LIMITE COMPROMETIDO, sem o corte por
      // `initialDate` e com as regras de status da FATURA — ver o docblock
      // de `CardLimitUsage`. Entram nesta mesma query de propósito: o join
      // com MOVEMENTS já está montado, e uma consulta separada por cartão
      // seria uma segunda leitura das mesmas linhas.
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE t.kind = 'EXPENSE' AND t.status <> 'CANCELED'), 0)`,
        'cardPurchases',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE t.kind = 'INCOME' AND t.status <> 'CANCELED'), 0)`,
        'cardRefunds',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE t.kind = 'TRANSFER_IN' AND t.status = 'PAID'), 0)`,
        'cardPayments',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE ${paidSince} AND t.kind = 'INCOME'), 0)`,
        'paidIncome',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE ${paidSince} AND t.kind = 'EXPENSE'), 0)`,
        'paidExpense',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE ${paidSince} AND t.kind = 'TRANSFER_IN'), 0)`,
        'transfersIn',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE ${paidSince} AND t.kind = 'TRANSFER'), 0)`,
        'transfersOut',
      )
      .addSelect(
        `COALESCE(SUM(CASE WHEN t.kind IN ('INCOME', 'TRANSFER_IN') THEN t.amount ELSE -t.amount END) FILTER (WHERE ${paidBefore}), 0)`,
        'disregardedNet',
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${paidBefore})`, 'disregardedCount')
      .where('a."userId" = :userId', { userId })
      .groupBy('a.id')
      .addGroupBy('a.name')
      .addGroupBy('a.type')
      .addGroupBy('a."initialBalance"')
      .addGroupBy('a."initialDate"')
      .addGroupBy('a."archivedAt"')
      .addGroupBy('a."closingDay"')
      .addGroupBy('a."dueDay"')
      .addGroupBy('a."creditLimit"')
      .orderBy('a.name', 'ASC');

    if (!includeArchived) {
      qb.andWhere('a."archivedAt" IS NULL');
    }

    const rows = await qb.getRawMany<BalanceRow>();
    return rows.map((row) => this.toBalance(row));
  }

  /**
   * Saldo de UMA conta. Inclui as arquivadas de propósito: quem chama é o
   * arquivamento, que precisa saber o saldo justamente da conta que está
   * prestes a sair do consolidado.
   */
  async getBalance(
    accountId: number,
    userId: number,
  ): Promise<AccountWithBalance> {
    const balances = await this.getBalances(userId, true);
    const balance = balances.find((b) => b.id === accountId);
    if (!balance) throw new NotFoundException('Conta não encontrada');
    return balance;
  }

  /**
   * CARTÃO NÃO ENTRA NO `totalBalance`, e a separação é o ponto.
   *
   * O saldo de um cartão é a dívida em aberto, negativa. Somá-lo aqui
   * transformaria "quanto eu tenho agora" em patrimônio líquido — mudança
   * de SIGNIFICADO do número herói, em silêncio, que é exatamente o tipo
   * de coisa que este projeto recusa em toda parte. Quem tem R$ 5.000 no
   * banco e R$ 1.200 de fatura tem cinco mil e deve mil e duzentos; o
   * total misto (3.800) não responde nenhuma das duas perguntas.
   *
   * A dívida sai ao lado, POSITIVA (`creditCardDebt` = 1200, não -1200):
   * "dívida de -1.200" é ambíguo o suficiente para a tela errar o sinal.
   * Somar os dois é decisão do front, com os dois números na mão.
   *
   * Não há caso legado: nenhum cartão existia antes desta migration, então
   * `totalBalance` continua devolvendo exatamente o que devolvia.
   */
  async getSummary(userId: number): Promise<AccountsBalanceSummary> {
    // Sem includeArchived: o total consolidado é só das contas em uso —
    // ver o docblock de AccountsBalanceSummary.
    const balances = await this.getBalances(userId);
    const cash = balances.filter((account) => !isCreditCard(account));
    const cards = balances.filter((account) => isCreditCard(account));

    const summary = new AccountsBalanceSummary();
    summary.totalBalance = cash.reduce(
      (total, account) => total.plus(account.currentBalance),
      new Decimal(0),
    );
    summary.accountCount = cash.length;
    summary.creditCardDebt = cards
      .reduce(
        (total, account) => total.plus(account.currentBalance),
        new Decimal(0),
      )
      .negated();
    summary.creditCardCount = cards.length;
    summary.generatedAt = new Date().toISOString();
    return summary;
  }

  private toBalance(row: BalanceRow): AccountWithBalance {
    const balance = new AccountWithBalance();
    balance.id = row.id;
    balance.name = row.name;
    balance.type = row.type;
    balance.closingDay = row.closingDay;
    balance.dueDay = row.dueDay;
    // `?? null` e não `=== null`: a coluna é nullable e o driver devolve
    // null, mas uma linha vinda de um SELECT que não a projete devolveria
    // `undefined` — e `new Decimal(undefined)` estoura. Ausente e nulo são o
    // mesmo estado aqui: não há limite cadastrado.
    balance.creditLimit =
      row.creditLimit == null ? null : new Decimal(row.creditLimit);
    balance.initialBalance = new Decimal(row.initialBalance);
    // A coluna é `date`, mas o driver pode devolver Date dependendo do
    // caminho da query — a resposta tem que sair 'YYYY-MM-DD' nos dois.
    balance.initialDate =
      row.initialDate instanceof Date
        ? row.initialDate.toISOString().slice(0, 10)
        : row.initialDate;
    balance.paidIncome = new Decimal(row.paidIncome);
    balance.paidExpense = new Decimal(row.paidExpense);
    balance.transfersIn = new Decimal(row.transfersIn);
    balance.transfersOut = new Decimal(row.transfersOut);
    balance.currentBalance = balance.initialBalance
      .plus(balance.paidIncome)
      .plus(balance.transfersIn)
      .minus(balance.paidExpense)
      .minus(balance.transfersOut);
    balance.archivedAt = row.archivedAt;

    // O limite é assunto de CARTÃO. Numa conta de caixa `creditLimit` é
    // nulo pelo CHECK, então `buildLimitUsage` já devolveria null — mas a
    // guarda por tipo fica explícita, porque "conta de caixa não tem limite"
    // é regra de negócio e não consequência de uma constraint distante.
    balance.limit = isCreditCard(balance)
      ? buildLimitUsage(
          balance.creditLimit,
          committedOf({
            initialBalance: balance.initialBalance,
            purchases: new Decimal(row.cardPurchases ?? 0),
            refunds: new Decimal(row.cardRefunds ?? 0),
            payments: new Decimal(row.cardPayments ?? 0),
          }),
        )
      : null;

    const disregarded = new AccountDisregardedBefore();
    disregarded.count = Number(row.disregardedCount ?? 0);
    disregarded.net = new Decimal(row.disregardedNet ?? 0);
    balance.disregardedBeforeInitialDate = disregarded;

    return balance;
  }
}
