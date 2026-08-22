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
import { User } from '../../users/entities/user.entity';

export enum AssetClass {
  ACAO = 'ACAO',
  BDR = 'BDR',
  CRIPTO = 'CRIPTO',
  RENDA_FIXA = 'RENDA_FIXA',
}

@Entity('assets')
@Index('uq_assets_user_ticker_class', ['userId', 'ticker', 'class'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class Asset {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', length: 20 })
  ticker: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'enum', enum: AssetClass })
  class: AssetClass;

  @Column({ type: 'char', length: 3 })
  currency: string;

  /**
   * Lote de importação que criou este registro, ou null se foi cadastrado
   * à mão. É o que permite desfazer uma importação inteira — inclusive os
   * cadastros que ela inventou a partir de um mapeamento errado.
   */
  @Column({ type: 'uuid', nullable: true })
  importBatchId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /** Soft delete apenas — operations referenciam o ativo e precisam do histórico intacto. */
  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
