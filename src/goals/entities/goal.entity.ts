import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import Decimal from 'decimal.js';
import { User } from '../../users/entities/user.entity';
import { Custodian } from '../../custodians/entities/custodian.entity';
import { Wallet } from '../../wallets/entities/wallet.entity';
import { AssetClass } from '../../assets/entities/asset.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

/**
 * De onde o valor acumulado da meta é lido. Metas leem o patrimônio real
 * (sem relançamento manual do que já está em operations/fixed-income);
 * MANUAL existe só para dinheiro que não é modelado no sistema.
 */
export enum GoalSourceType {
  PATRIMONIO_TOTAL = 'PATRIMONIO_TOTAL',
  CLASSE_ATIVO = 'CLASSE_ATIVO',
  CUSTODIANTE = 'CUSTODIANTE',
  CARTEIRA = 'CARTEIRA',
  MANUAL = 'MANUAL',
}

export enum GoalStatus {
  EM_ANDAMENTO = 'EM_ANDAMENTO',
  ATINGIDA = 'ATINGIDA',
  CANCELADA = 'CANCELADA',
}

@Entity('goals')
@Index('idx_goals_user_status', ['userId', 'status'])
export class Goal {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  targetAmount: Decimal;

  /** Opcional — meta sem prazo não calcula aporte mensal necessário. */
  @Column({ type: 'date', nullable: true })
  targetDate: string | null;

  @Column({ type: 'enum', enum: GoalSourceType })
  sourceType: GoalSourceType;

  @Column({ type: 'enum', enum: AssetClass, nullable: true })
  sourceAssetClass: AssetClass | null;

  @Column({ type: 'uuid', nullable: true })
  sourceCustodianId: string | null;

  @ManyToOne(() => Custodian, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'sourceCustodianId' })
  sourceCustodian: Custodian | null;

  @Column({ type: 'uuid', nullable: true })
  sourceWalletId: string | null;

  @ManyToOne(() => Wallet, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'sourceWalletId' })
  sourceWallet: Wallet | null;

  /** Só usado quando sourceType = MANUAL. */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  manualAmount: Decimal | null;

  @Column({
    type: 'enum',
    enum: GoalStatus,
    default: GoalStatus.EM_ANDAMENTO,
  })
  status: GoalStatus;

  /**
   * Carimbo do momento em que a meta foi atingida. Junto com achievedAmount,
   * é o que garante que uma meta ATINGIDA nunca "desatinge": a partir daí o
   * valor de referência não é mais consultado, é lido congelado daqui.
   */
  @Column({ type: 'timestamptz', nullable: true })
  achievedAt: Date | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  achievedAmount: Decimal | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
