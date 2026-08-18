import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Transaction, TransactionStatus } from './entities/transaction.entity';
import { Category } from './entities/category.entity';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { UpdateTransactionSeriesDto } from './dto/update-transaction-series.dto';
import { MarkTransactionPaidDto } from './dto/mark-paid.dto';
import { FindTransactionsQueryDto } from './dto/find-transactions-query.dto';
import { splitInstallments } from './utils/installment.util';
import { addMonths, normalizeToFirstOfMonth } from './utils/date.util';

@Injectable()
export class TransactionsService {
  constructor(
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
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

    return qb.getMany();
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
      tx.categoryId = category.id;
      tx.categoryNameSnapshot = category.name;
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
    // softRemove(entity) em vez de softDelete({id}): exclusão por critério não
    // emite evento de entity e não geraria log de auditoria (ver
    // audit/audit.subscriber.ts).
    await this.transactions.softRemove(tx);
  }

  private assertEditable(tx: Transaction): void {
    if (tx.status !== TransactionStatus.PENDING) {
      throw new BadRequestException(
        'Só é possível editar uma transação PENDING',
      );
    }
  }
}
