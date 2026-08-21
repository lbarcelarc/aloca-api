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

/**
 * O que a linha de `transactions` REPRESENTA.
 *
 * Superconjunto de `TransactionType` (que é o tipo da CATEGORIA), e enum
 * separado de propósito, em TS e no Postgres — `categories_type_enum` e
 * `transactions_type_enum` sempre foram tipos distintos. Se `TRANSFER`
 * entrasse no enum compartilhado, `POST /categories` passaria a aceitar
 * uma categoria de transferência, que o banco recusaria com 500.
 *
 * `TRANSFER` não é receita nem despesa: é o mesmo dinheiro mudando de
 * conta. Fica fora de todo total de receita/despesa e de todo relatório
 * de gasto por categoria — e fica por CONSTRUÇÃO, não por filtro que
 * alguém precise lembrar de manter: os agregados são montados
 * selecionando INCOME e EXPENSE, então quem não é nenhum dos dois nunca
 * entra.
 */
export enum TransactionKind {
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
  TRANSFER = 'TRANSFER',
}

/**
 * Ponte entre o tipo da categoria e o tipo do lançamento. São enums
 * distintos com valores que coincidem em INCOME/EXPENSE, e o TypeScript
 * recusa compará-los direto.
 */
export function matchesCategoryType(
  categoryType: TransactionType,
  kind: TransactionKind,
): boolean {
  return (categoryType as string) === (kind as string);
}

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
@Index('ix_tx_user_destination_account', ['userId', 'destinationAccountId'])
export class Transaction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'enum', enum: TransactionKind })
  type: TransactionKind;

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

  /**
   * Nulo APENAS em transferência, que não tem categoria para congelar.
   * Em receita e despesa continua sempre preenchido — o CHECK
   * `chk_transactions_transfer_shape` é quem garante os dois casos.
   */
  @Column({ type: 'varchar', length: 80, nullable: true })
  categoryNameSnapshot: string | null;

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

  /**
   * Conta de DESTINO, preenchida só em `TRANSFER` — nela, `accountId` é a
   * origem.
   *
   * Transferência é UM registro, não duas linhas (débito e crédito)
   * ligadas por um id de grupo. Com duas linhas, o invariante "mover
   * dinheiro não cria nem destrói dinheiro" passaria a depender de o
   * código manter o par em sincronia: pagar uma perna e não a outra faz
   * dinheiro sumir, cancelar uma só faz dinheiro nascer. Com uma linha, o
   * invariante É a linha — um evento, um status, uma data de pagamento.
   *
   * O preço fica no cálculo de saldo, e é contido: a soma por conta passa
   * a rodar contra uma relação derivada onde a transferência aparece duas
   * vezes com sinais opostos (ver `AccountBalanceService`).
   *
   * A forma da linha é garantida pelo CHECK `chk_transactions_transfer_shape`:
   * transferência exige destino, destino diferente da origem e categoria
   * nula; não-transferência exige destino nulo. Transferência para si
   * mesma e despesa com destino são impossíveis no banco, não apenas
   * improváveis no service.
   */
  @Column({ type: 'uuid', nullable: true })
  destinationAccountId: string | null;

  @ManyToOne(() => Account, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'destinationAccountId' })
  destinationAccount: Account | null;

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
