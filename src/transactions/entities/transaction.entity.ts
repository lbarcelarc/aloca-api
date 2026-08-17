import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import Decimal from 'decimal.js';
import { User } from '../../users/entities/user.entity';
import { Category, TransactionType } from './category.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

export { TransactionType };

export enum TransactionStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  CANCELED = 'CANCELED',
}

@Entity('transactions')
@Index('ix_tx_user_competence', ['userId', 'competenceDate'])
@Index('ix_tx_user_status_due', ['userId', 'status', 'dueDate'])
@Index('ix_tx_parent', ['parentTransactionId'])
export class Transaction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'enum', enum: TransactionType })
  type: TransactionType;

  @Column({
    type: 'enum',
    enum: TransactionStatus,
    default: TransactionStatus.PENDING,
  })
  status: TransactionStatus;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  amount: Decimal;

  @Column({ type: 'varchar', length: 160 })
  description: string;

  @Column({ type: 'uuid', nullable: true })
  categoryId: string | null;

  @ManyToOne(() => Category, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'categoryId' })
  category: Category | null;

  @Column({ type: 'varchar', length: 80 })
  categoryNameSnapshot: string;

  @Column({ type: 'date' })
  competenceDate: string;

  @Column({ type: 'date' })
  dueDate: string;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  parentTransactionId: string | null;

  @ManyToOne(() => Transaction, (t) => t.installments, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn({ name: 'parentTransactionId' })
  parent: Transaction | null;

  @OneToMany(() => Transaction, (t) => t.parent)
  installments: Transaction[];

  @Column({ type: 'int', default: 1 })
  installmentNumber: number;

  @Column({ type: 'int', default: 1 })
  installmentTotal: number;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  installmentPlanAmount: Decimal | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
