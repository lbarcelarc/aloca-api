import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Account, AccountType } from './entities/account.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import {
  AccountDisregardedBefore,
  AccountWithBalance,
  AccountsBalanceSummary,
} from './dto/account-balance.dto';

interface BalanceRow {
  id: string;
  name: string;
  type: AccountType;
  initialBalance: string;
  initialDate: string | Date;
  archivedAt: Date | null;
  paidIncome: string;
  paidExpense: string;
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
 *           + Σ receitas PAGAS   com paidAt >= initialDate
 *           - Σ despesas PAGAS   com paidAt >= initialDate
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
 * A agregação é UMA query com GROUP BY: o SUM sai do Postgres como string
 * e entra direto em Decimal. Somar em JS aqui significaria float, que é
 * proibido em valor monetário neste projeto.
 */
@Injectable()
export class AccountBalanceService {
  constructor(
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
  ) {}

  async getBalances(
    userId: string,
    includeArchived = false,
  ): Promise<AccountWithBalance[]> {
    const paidSince = `t.status = 'PAID' AND t."paidAt"::date >= a."initialDate"`;
    const paidBefore = `t.status = 'PAID' AND t."paidAt"::date < a."initialDate"`;

    const qb = this.accounts
      .createQueryBuilder('a')
      .leftJoin(
        Transaction,
        't',
        't."accountId" = a.id AND t."deletedAt" IS NULL',
      )
      .select('a.id', 'id')
      .addSelect('a.name', 'name')
      .addSelect('a.type', 'type')
      .addSelect('a."initialBalance"', 'initialBalance')
      .addSelect('a."initialDate"', 'initialDate')
      .addSelect('a."archivedAt"', 'archivedAt')
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE ${paidSince} AND t.type = 'INCOME'), 0)`,
        'paidIncome',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE ${paidSince} AND t.type = 'EXPENSE'), 0)`,
        'paidExpense',
      )
      .addSelect(
        `COALESCE(SUM(CASE WHEN t.type = 'INCOME' THEN t.amount ELSE -t.amount END) FILTER (WHERE ${paidBefore}), 0)`,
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
      .orderBy('a.name', 'ASC');

    if (!includeArchived) {
      qb.andWhere('a."archivedAt" IS NULL');
    }

    const rows = await qb.getRawMany<BalanceRow>();
    return rows.map((row) => this.toBalance(row));
  }

  async getSummary(userId: string): Promise<AccountsBalanceSummary> {
    // Sem includeArchived: o total consolidado é só das contas em uso —
    // ver o docblock de AccountsBalanceSummary.
    const balances = await this.getBalances(userId);

    const summary = new AccountsBalanceSummary();
    summary.totalBalance = balances.reduce(
      (total, account) => total.plus(account.currentBalance),
      new Decimal(0),
    );
    summary.accountCount = balances.length;
    summary.generatedAt = new Date().toISOString();
    return summary;
  }

  private toBalance(row: BalanceRow): AccountWithBalance {
    const balance = new AccountWithBalance();
    balance.id = row.id;
    balance.name = row.name;
    balance.type = row.type;
    balance.initialBalance = new Decimal(row.initialBalance);
    // A coluna é `date`, mas o driver pode devolver Date dependendo do
    // caminho da query — a resposta tem que sair 'YYYY-MM-DD' nos dois.
    balance.initialDate =
      row.initialDate instanceof Date
        ? row.initialDate.toISOString().slice(0, 10)
        : row.initialDate;
    balance.paidIncome = new Decimal(row.paidIncome);
    balance.paidExpense = new Decimal(row.paidExpense);
    balance.currentBalance = balance.initialBalance
      .plus(balance.paidIncome)
      .minus(balance.paidExpense);
    balance.archivedAt = row.archivedAt;

    const disregarded = new AccountDisregardedBefore();
    disregarded.count = Number(row.disregardedCount ?? 0);
    disregarded.net = new Decimal(row.disregardedNet ?? 0);
    balance.disregardedBeforeInitialDate = disregarded;

    return balance;
  }
}
