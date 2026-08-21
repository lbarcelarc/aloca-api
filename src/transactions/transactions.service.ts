import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import {
  Transaction,
  TransactionStatus,
  TransactionType,
} from './entities/transaction.entity';
import { Category } from './entities/category.entity';
import { Account } from '../accounts/entities/account.entity';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { UpdateTransactionSeriesDto } from './dto/update-transaction-series.dto';
import { MarkTransactionPaidDto } from './dto/mark-paid.dto';
import { FindTransactionsQueryDto } from './dto/find-transactions-query.dto';
import {
  TransactionsSummary,
  TransactionsSummaryBalance,
  TransactionsSummaryCounts,
  TransactionsSummaryTotals,
} from './dto/transactions-summary.dto';
import { splitInstallments } from './utils/installment.util';
import { addMonths, normalizeToFirstOfMonth } from './utils/date.util';

@Injectable()
export class TransactionsService {
  constructor(
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
  ) {}

  async create(
    userId: string,
    dto: CreateTransactionDto,
  ): Promise<Transaction[]> {
    const category = await this.categories.findOne({
      where: { id: dto.categoryId, userId },
    });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    if (category.type !== dto.type) {
      throw new BadRequestException(
        'O tipo da transação não corresponde ao tipo da categoria',
      );
    }
    this.assertCategoryNotArchived(category);

    const account = await this.findAccount(dto.accountId, userId);
    this.assertAccountNotArchived(account);

    const installmentTotal = dto.installmentTotal ?? 1;
    const totalAmount = new Decimal(dto.amount);
    const installmentAmounts = splitInstallments(totalAmount, installmentTotal);

    const firstCompetence = normalizeToFirstOfMonth(dto.competenceDate);

    const rows: Transaction[] = [];
    let parentId: string | null = null;

    for (let i = 0; i < installmentTotal; i++) {
      const tx = this.transactions.create({
        userId,
        type: dto.type,
        status: TransactionStatus.PENDING,
        amount: installmentAmounts[i],
        description: dto.description,
        categoryId: category.id,
        categoryNameSnapshot: category.name,
        // Todas as parcelas nascem na MESMA conta: o parcelamento é um
        // compromisso único quebrado em competências, não N decisões de
        // pagamento independentes. Mover uma parcela de conta depois é
        // edição normal, uma a uma.
        accountId: account.id,
        competenceDate: addMonths(firstCompetence, i),
        dueDate: addMonths(dto.dueDate, i),
        parentTransactionId: parentId,
        installmentNumber: i + 1,
        installmentTotal,
        installmentPlanAmount:
          i === 0 && installmentTotal > 1 ? totalAmount : null,
        notes: dto.notes ?? null,
      });

      const saved: Transaction = await this.transactions.save(tx);
      if (i === 0) parentId = saved.id;
      rows.push(saved);
    }

    return rows;
  }

  findAll(
    userId: string,
    query: FindTransactionsQueryDto,
  ): Promise<Transaction[]> {
    const qb = this.transactions
      .createQueryBuilder('t')
      .where('t.userId = :userId', { userId })
      .orderBy('t.dueDate', 'ASC');

    if (query.month) {
      qb.andWhere('t.competenceDate = :month', {
        month: normalizeToFirstOfMonth(query.month),
      });
    }
    if (query.status) {
      qb.andWhere('t.status = :status', { status: query.status });
    }
    if (query.type) {
      qb.andWhere('t.type = :type', { type: query.type });
    }
    if (query.categoryId) {
      qb.andWhere('t.categoryId = :categoryId', {
        categoryId: query.categoryId,
      });
    }
    if (query.accountId) {
      qb.andWhere('t.accountId = :accountId', { accountId: query.accountId });
    }

    return qb.getMany();
  }

  /**
   * Agregado mensal de receitas e despesas. Existe porque o front não pode
   * somar dinheiro: `GET /transactions` devolve a lista crua, e somar em JS
   * significa float — proibido em valor monetário neste projeto.
   *
   * Duas regras de negócio embutidas, ambas deliberadas:
   *
   * 1. `total` = PENDING + PAID. CANCELED aparece no payload (a tela quer
   *    poder mostrá-lo) mas nunca é somado: transação cancelada não é
   *    dinheiro que entrou nem saiu.
   * 2. Cada parcela conta como uma linha, que é como o parcelamento já vive
   *    no banco — somar a série inteira aqui contaria meses futuros no mês
   *    corrente.
   *
   * Uma única query com GROUP BY: o SUM sai do Postgres como string e entra
   * direto em Decimal, sem passar por number em momento nenhum.
   */
  async getSummary(
    userId: string,
    month?: string,
    accountId?: string,
  ): Promise<TransactionsSummary> {
    const referenceMonth = month ? normalizeToFirstOfMonth(month) : null;

    const qb = this.transactions
      .createQueryBuilder('t')
      .select('t.type', 'type')
      .addSelect('t.status', 'status')
      .addSelect('SUM(t.amount)', 'sum')
      .addSelect('COUNT(*)', 'count')
      .where('t.userId = :userId', { userId })
      .groupBy('t.type')
      .addGroupBy('t.status');

    if (referenceMonth) {
      qb.andWhere('t.competenceDate = :referenceMonth', { referenceMonth });
    }
    if (accountId) {
      qb.andWhere('t.accountId = :accountId', { accountId });
    }

    const rows = await qb.getRawMany<{
      type: TransactionType;
      status: TransactionStatus;
      sum: string | null;
      count: string;
    }>();

    const summary = new TransactionsSummary();
    summary.referenceMonth = referenceMonth;
    summary.income = this.buildTotals(rows, TransactionType.INCOME);
    summary.expense = this.buildTotals(rows, TransactionType.EXPENSE);

    summary.balance = new TransactionsSummaryBalance();
    summary.balance.pending = summary.income.pending.minus(
      summary.expense.pending,
    );
    summary.balance.paid = summary.income.paid.minus(summary.expense.paid);
    summary.balance.total = summary.income.total.minus(summary.expense.total);

    return summary;
  }

  private buildTotals(
    rows: Array<{
      type: TransactionType;
      status: TransactionStatus;
      sum: string | null;
      count: string;
    }>,
    type: TransactionType,
  ): TransactionsSummaryTotals {
    // Grupo ausente (nenhuma linha daquele tipo/status) é zero, nunca null:
    // a resposta tem sempre a mesma forma, com ou sem movimento no mês.
    const sumOf = (status: TransactionStatus): Decimal => {
      const row = rows.find((r) => r.type === type && r.status === status);
      return new Decimal(row?.sum ?? 0);
    };
    const countOf = (status: TransactionStatus): number => {
      const row = rows.find((r) => r.type === type && r.status === status);
      return Number(row?.count ?? 0);
    };

    const totals = new TransactionsSummaryTotals();
    totals.pending = sumOf(TransactionStatus.PENDING);
    totals.paid = sumOf(TransactionStatus.PAID);
    totals.canceled = sumOf(TransactionStatus.CANCELED);
    totals.total = totals.pending.plus(totals.paid);

    totals.count = new TransactionsSummaryCounts();
    totals.count.pending = countOf(TransactionStatus.PENDING);
    totals.count.paid = countOf(TransactionStatus.PAID);
    totals.count.canceled = countOf(TransactionStatus.CANCELED);

    return totals;
  }

  async findOne(id: string, userId: string): Promise<Transaction> {
    const tx = await this.transactions.findOne({ where: { id, userId } });
    if (!tx) throw new NotFoundException('Transação não encontrada');
    return tx;
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateTransactionDto,
  ): Promise<Transaction> {
    const tx = await this.findOne(id, userId);
    this.assertEditable(tx);

    if (dto.categoryId && dto.categoryId !== tx.categoryId) {
      const category = await this.categories.findOne({
        where: { id: dto.categoryId, userId },
      });
      if (!category) throw new NotFoundException('Categoria não encontrada');
      if (category.type !== tx.type) {
        throw new BadRequestException(
          'O tipo da categoria não corresponde ao tipo da transação',
        );
      }
      this.assertCategoryNotArchived(category);
      tx.categoryId = category.id;
      tx.categoryNameSnapshot = category.name;
    }

    if (dto.accountId && dto.accountId !== tx.accountId) {
      const account = await this.findAccount(dto.accountId, userId);
      this.assertAccountNotArchived(account);
      tx.accountId = account.id;
    }

    if (dto.description !== undefined) tx.description = dto.description;
    if (dto.amount !== undefined) tx.amount = new Decimal(dto.amount);
    if (dto.dueDate !== undefined) tx.dueDate = dto.dueDate;
    if (dto.notes !== undefined) tx.notes = dto.notes;

    return this.transactions.save(tx);
  }

  /**
   * Edição em lote: só afeta a parcela alvo e as futuras da mesma série que
   * ainda estejam PENDING. Parcelas pagas/canceladas nunca são tocadas.
   */
  async updateSeries(
    id: string,
    userId: string,
    dto: UpdateTransactionSeriesDto,
  ): Promise<Transaction[]> {
    const anchor = await this.findOne(id, userId);
    const rootId = anchor.parentTransactionId ?? anchor.id;

    const series = await this.transactions.find({
      where: [
        { id: rootId, userId },
        { parentTransactionId: rootId, userId },
      ],
    });

    let category: Category | null = null;
    if (dto.categoryId) {
      category = await this.categories.findOne({
        where: { id: dto.categoryId, userId },
      });
      if (!category) throw new NotFoundException('Categoria não encontrada');
      this.assertCategoryNotArchived(category);
    }

    const editable = series.filter(
      (t) =>
        t.installmentNumber >= anchor.installmentNumber &&
        t.status === TransactionStatus.PENDING,
    );

    for (const tx of editable) {
      if (category) {
        if (category.type !== tx.type) {
          throw new BadRequestException(
            'O tipo da categoria não corresponde ao tipo da transação',
          );
        }
        tx.categoryId = category.id;
        tx.categoryNameSnapshot = category.name;
      }
      if (dto.description !== undefined) tx.description = dto.description;
      if (dto.notes !== undefined) tx.notes = dto.notes;
    }

    return this.transactions.save(editable);
  }

  async markPaid(
    id: string,
    userId: string,
    dto: MarkTransactionPaidDto,
  ): Promise<Transaction> {
    const tx = await this.findOne(id, userId);
    if (tx.status !== TransactionStatus.PENDING) {
      throw new BadRequestException(
        'Só é possível marcar como paga uma transação PENDING',
      );
    }
    tx.status = TransactionStatus.PAID;
    tx.paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
    return this.transactions.save(tx);
  }

  async cancel(id: string, userId: string): Promise<Transaction> {
    const tx = await this.findOne(id, userId);
    if (tx.status === TransactionStatus.PAID) {
      throw new BadRequestException(
        'Não é possível cancelar uma transação já paga',
      );
    }
    tx.status = TransactionStatus.CANCELED;
    return this.transactions.save(tx);
  }

  async remove(id: string, userId: string): Promise<void> {
    const tx = await this.findOne(id, userId);
    if (tx.status === TransactionStatus.PAID) {
      throw new BadRequestException(
        'Não é possível excluir uma transação já paga',
      );
    }
    // softRemove(entity) em vez de softDelete({id}): exclusão pela entity
    // carregada passa pela validação e pelos hooks de entidade do TypeORM,
    // que a exclusão por critério pula.
    await this.transactions.softRemove(tx);
  }

  /**
   * Categoria arquivada não recebe lançamento NOVO — "some da seleção" é
   * regra de servidor, não só de tela: formulário com dado velho em cache,
   * ou chamada direta à API, não podem furar o arquivamento.
   *
   * Só dispara quando o categoryId arquivado vem EXPLICITAMENTE no corpo.
   * Transação existente cuja categoria foi arquivada depois continua
   * editável em valor, descrição e datas — arquivar não congela o passado.
   */
  private assertCategoryNotArchived(category: Category): void {
    if (category.archivedAt) {
      throw new ConflictException(
        `A categoria "${category.name}" está arquivada e não aceita ` +
          'lançamentos novos. Desarquive-a ou escolha outra.',
      );
    }
  }

  private async findAccount(id: string, userId: string): Promise<Account> {
    const account = await this.accounts.findOne({ where: { id, userId } });
    if (!account) throw new NotFoundException('Conta não encontrada');
    return account;
  }

  /**
   * Conta arquivada não recebe lançamento NOVO, pela mesma razão da
   * categoria arquivada: "some da seleção" é regra de servidor, não só de
   * tela. Lançamento já existente numa conta arquivada depois continua
   * editável — arquivar não congela o passado.
   */
  private assertAccountNotArchived(account: Account): void {
    if (account.archivedAt) {
      throw new ConflictException(
        `A conta "${account.name}" está arquivada e não aceita lançamentos ` +
          'novos. Desarquive-a ou escolha outra.',
      );
    }
  }

  private assertEditable(tx: Transaction): void {
    if (tx.status !== TransactionStatus.PENDING) {
      throw new BadRequestException(
        'Só é possível editar uma transação PENDING',
      );
    }
  }
}
