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
import { ImportBatch } from '../../imports/entities/import-batch.entity';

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
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  userId: number;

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
  @Index('ix_assets_import_batch')
  @Column({ type: 'int', nullable: true })
  importBatchId: number | null;

  /**
   * A relação existe para que a FK (`ON DELETE SET NULL`) e o índice
   * VIAJEM COM A ENTITY. Eles nasceram em SQL cru no Bloco 3d e, por não
   * estarem declarados aqui, quase sumiram quando o schema foi recriado na
   * troca de uuid por inteiro — o mesmo susto dos três CHECK.
   *
   * `SET NULL` e não CASCADE: desfazer um lote APAGA as operações dele,
   * mas o cadastro que passou a ser usado à mão sobrevive perdendo apenas
   * a marca de origem.
   */
  @ManyToOne(() => ImportBatch, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'importBatchId' })
  importBatch: ImportBatch | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /** Soft delete apenas — operations referenciam o ativo e precisam do histórico intacto. */
  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
