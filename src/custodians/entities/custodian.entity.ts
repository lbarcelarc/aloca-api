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

@Entity('custodians')
@Index('uq_custodians_user_name', ['userId', 'name'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class Custodian {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', length: 80 })
  name: string;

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

  /** Soft delete apenas — operations referenciam a corretora/custodiante. */
  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
