import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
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
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

export enum FixedIncomePaperType {
  CDB = 'CDB',
  LCI = 'LCI',
  LCA = 'LCA',
}

export enum FixedIncomeIndexType {
  CDI = 'CDI',
  IPCA = 'IPCA',
  PREFIXADO = 'PREFIXADO',
}

export enum FixedIncomeStatus {
  ATIVA = 'ATIVA',
  RESGATADA = 'RESGATADA',
}

@Entity('fixed_income_applications')
@Index('ix_fixed_income_user_status', ['userId', 'status'])
@Index('ix_fixed_income_user_wallet', ['userId', 'walletId', 'status'])
export class FixedIncomeApplication {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'uuid' })
  custodianId: string;

  @ManyToOne(() => Custodian, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'custodianId' })
  custodian: Custodian;

  /**
   * Carteira (pote) à qual a aplicação pertence. Eixo organizacional, sem
   * efeito em custódia ou apuração — ver o docblock de Wallet. Aplicação de
   * renda fixa é indivisível, então leva walletId direto na linha (ao
   * contrário de posições de renda variável, cuja carteira vive em
   * position_wallet_assignments, por par ativo+custodiante).
   */
  @Column({ type: 'uuid' })
  walletId: string;

  @ManyToOne(() => Wallet, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'walletId' })
  wallet: Wallet;

  @Column({ type: 'enum', enum: FixedIncomePaperType })
  paperType: FixedIncomePaperType;

  /** Metadado informativo — não entra no cálculo nesta fase (ver contractedRate). */
  @Column({ type: 'enum', enum: FixedIncomeIndexType })
  indexType: FixedIncomeIndexType;

  /**
   * Taxa efetiva anualizada já resolvida (% ao ano), ex: 13.65 = 13.65% a.a.
   * Para PREFIXADO é a taxa contratada diretamente; para CDI/IPCA é o
   * percentual efetivo que o usuário já calculou por fora (ex: sabe que
   * 110% do CDI atual ≈ 13.2% a.a.).
   *
   * TODO(fase futura): quando houver integração com série histórica real de
   * CDI/IPCA, este campo deve deixar de ser input manual para CDI/IPCA e
   * passar a ser derivado automaticamente do percentual contratado sobre o
   * indexador aplicado à série real no período.
   */
  @Column({
    type: 'numeric',
    precision: 7,
    scale: 4,
    transformer: new DecimalTransformer(4),
  })
  contractedRate: Decimal;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  principal: Decimal;

  @Column({ type: 'date' })
  applicationDate: string;

  @Column({
    type: 'enum',
    enum: FixedIncomeStatus,
    default: FixedIncomeStatus.ATIVA,
  })
  status: FixedIncomeStatus;

  @Column({ type: 'date', nullable: true })
  redemptionDate: string | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  grossRedemptionValue: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  iofWithheld: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  irWithheld: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  netRedemptionValue: Decimal | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
