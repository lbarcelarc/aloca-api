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
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

export enum TaxAssetClass {
  /** Ações e BDRs são tratados como a mesma classe fiscal. */
  ACOES = 'ACOES',
  /** Classe fiscal totalmente separada — prejuízo nunca compensa ACOES. */
  CRYPTO = 'CRYPTO',
}

export enum TaxModality {
  SWING = 'SWING',
  DAY = 'DAY',
  /** Usada só em CRYPTO — não distingue day/swing trade. */
  UNIFIED = 'UNIFIED',
}

@Entity('tax_monthly_assessments')
@Index(
  'uq_tax_assessment_user_month_class_modality',
  ['userId', 'referenceMonth', 'assetClass', 'modality'],
  { unique: true },
)
export class TaxMonthlyAssessment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'date' })
  referenceMonth: string;

  @Column({ type: 'enum', enum: TaxAssetClass })
  assetClass: TaxAssetClass;

  @Column({ type: 'enum', enum: TaxModality })
  modality: TaxModality;

  /** Soma bruta das vendas do mês nessa classe+modalidade — base da isenção. */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  totalSold: Decimal;

  /** Ganho/prejuízo bruto do mês (pode ser negativo). */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  grossResult: Decimal;

  /** true quando SWING e totalSold <= 20.000,00 (day trade nunca isenta). */
  @Column({ type: 'boolean', default: false })
  isExempt: boolean;

  /** Prejuízo acumulado disponível no INÍCIO deste mês (antes da compensação). */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  lossCarriedForward: Decimal;

  /** Ganho líquido tributável do mês, sempre >= 0. */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  taxableGain: Decimal;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  taxDue: Decimal;

  /** Saldo de prejuízo que sobra para compensar meses futuros. */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  lossCarriedToNextMonth: Decimal;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
