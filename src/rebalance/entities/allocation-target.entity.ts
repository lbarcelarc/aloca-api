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
import { Asset, AssetClass } from '../../assets/entities/asset.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

/**
 * Meta de alocação: exatamente um de assetId/assetClass é preenchido, nunca
 * os dois nem nenhum (validado no service). Metas por ativo específico
 * "furam" o balde da classe correspondente — o valor atual dessa classe
 * exclui os ativos que já têm meta própria, para nunca contar duas vezes.
 */
@Entity('allocation_targets')
@Index('uq_allocation_target_user_asset', ['userId', 'assetId'], {
  unique: true,
  where: '"assetId" IS NOT NULL',
})
@Index('uq_allocation_target_user_class', ['userId', 'assetClass'], {
  unique: true,
  where: '"assetClass" IS NOT NULL',
})
export class AllocationTarget {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'uuid', nullable: true })
  assetId: string | null;

  @ManyToOne(() => Asset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'assetId' })
  asset: Asset | null;

  /**
   * RENDA_FIXA aqui não referencia Asset (renda fixa não usa Asset/Operation
   * — ver fixed-income) — o valor atual dessa classe vem da soma "a
   * mercado-modelo" das aplicações ATIVAS.
   */
  @Column({ type: 'enum', enum: AssetClass, nullable: true })
  assetClass: AssetClass | null;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  targetPercentage: Decimal;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
