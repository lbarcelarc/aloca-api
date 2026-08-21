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
import { Account } from '../../accounts/entities/account.entity';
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
@Index('ix_tx_user_account', ['userId', 'accountId'])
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

  /**
   * De onde o dinheiro sai ou para onde entra. OBRIGATÓRIO: lançamento sem
   * conta é lançamento que não move saldo nenhum, e era exatamente o que
   * impedia o Aloca de responder "quanto eu tenho agora".
   *
   * A FK é `ON DELETE CASCADE`, e não RESTRICT, de propósito. Quem protege
   * o histórico é o 409 de `AccountsService.remove` (conta com lançamento
   * não é excluível, arquiva-se). A ação da FK só decide o que acontece no
   * cascade de `DELETE /users/me`, e ali apagar as transações junto é o
   * comportamento certo — um RESTRICT aqui seria mais uma FK entre tabelas
   * irmãs capaz de derrubar aquele delete (ver 6h no CLAUDE.md).
   *
   * NÃO tem snapshot do nome, ao contrário de `categoryNameSnapshot`: a
   * conta nunca é excluída enquanto tiver lançamento, então o nome está
   * sempre alcançável pela relação. O snapshot da categoria existe porque
   * lá a exclusão é possível e o `SET NULL` deixa a transação órfã.
   */
  @Column({ type: 'uuid' })
  accountId: string;

  @ManyToOne(() => Account, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'accountId' })
  account: Account;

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
