import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Budget } from './entities/budget.entity';
import { Category } from '../transactions/entities/category.entity';
import {
  Transaction,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';
import { UpsertBudgetDto } from './dto/upsert-budget.dto';
import { normalizeToFirstOfMonth } from '../transactions/utils/date.util';
import { SpentRow, toSpentMap } from './utils/spent.util';

export interface BudgetWithSpent extends Budget {
  spent: Decimal;
}

@Injectable()
export class BudgetsService {
  constructor(
    @InjectRepository(Budget)
    private readonly budgets: Repository<Budget>,
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
  ) {}

  async upsert(userId: number, dto: UpsertBudgetDto): Promise<Budget> {
    const category = await this.categories.findOne({
      where: { id: dto.categoryId, userId },
    });
    if (!category) throw new NotFoundException('Categoria não encontrada');

    const referenceMonth = normalizeToFirstOfMonth(dto.referenceMonth);
    const limitAmount = new Decimal(dto.limitAmount);

    const existing = await this.budgets.findOne({
      where: { userId, categoryId: dto.categoryId, referenceMonth },
    });

    if (existing) {
      existing.limitAmount = limitAmount;
      return this.budgets.save(existing);
    }

    const budget = this.budgets.create({
      userId,
      categoryId: dto.categoryId,
      referenceMonth,
      limitAmount,
    });
    return this.budgets.save(budget);
  }

  async findForMonth(
    userId: number,
    month: string,
  ): Promise<BudgetWithSpent[]> {
    const referenceMonth = normalizeToFirstOfMonth(month);

    const budgets = await this.budgets.find({
      where: { userId, referenceMonth },
      relations: ['category'],
    });

    const spentRows = await this.transactions
      .createQueryBuilder('t')
      .select('t.categoryId', 'categoryId')
      .addSelect('SUM(t.amount)', 'spent')
      .where('t.userId = :userId', { userId })
      .andWhere('t.competenceDate = :referenceMonth', { referenceMonth })
      .andWhere('t.status != :canceled', {
        canceled: TransactionStatus.CANCELED,
      })
      .groupBy('t.categoryId')
      .getRawMany<SpentRow>();

    const spentMap = toSpentMap(spentRows);

    return budgets.map((budget) => ({
      ...budget,
      spent: spentMap.get(budget.categoryId) ?? new Decimal(0),
    }));
  }

  async remove(id: number, userId: number): Promise<void> {
    const budget = await this.budgets.findOne({ where: { id, userId } });
    if (!budget) throw new NotFoundException('Orçamento não encontrado');
    await this.budgets.delete({ id, userId });
  }
}
