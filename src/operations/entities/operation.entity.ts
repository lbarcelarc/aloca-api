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
import { ImportBatch } from '../../imports/entities/import-batch.entity';
import { Asset } from '../../assets/entities/asset.entity';
import { Custodian } from '../../custodians/entities/custodian.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

export enum OperationType {
  BUY = 'BUY',
  SELL = 'SELL',
  SPLIT = 'SPLIT', // desdobramento
  REVERSE_SPLIT = 'REVERSE_SPLIT', // grupamento
  BONUS = 'BONUS', // bonificação
  DIVIDEND = 'DIVIDEND',
  JCP = 'JCP',
}

@Entity('operations')
@Index('ix_op_position', ['userId', 'assetId', 'custodianId', 'operationDate'])
export class Operation {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'int' })
  assetId: number;

  @ManyToOne(() => Asset, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'assetId' })
  asset: Asset;

  @Column({ type: 'int' })
  custodianId: number;

  @ManyToOne(() => Custodian, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'custodianId' })
  custodian: Custodian;

  @Column({ type: 'enum', enum: OperationType })
  type: OperationType;

  @Column({ type: 'date' })
  operationDate: string;

  // BUY / SELL
  @Column({
    type: 'numeric',
    precision: 24,
    scale: 8,
    nullable: true,
    transformer: new DecimalTransformer(8),
  })
  quantity: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 8,
    nullable: true,
    transformer: new DecimalTransformer(8),
  })
  unitPrice: Decimal | null;

  /** Corretagem/taxas. Soma ao custo na compra; não afeta o PM das cotas remanescentes na venda. */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  fees: Decimal | null;

  // SPLIT / REVERSE_SPLIT — ex: desdobramento 1:2 -> from=1,to=2 | grupamento 10:1 -> from=10,to=1
  @Column({ type: 'int', nullable: true })
  splitRatioFrom: number | null;

  @Column({ type: 'int', nullable: true })
  splitRatioTo: number | null;

  // BONUS (bonificação)
  @Column({
    type: 'numeric',
    precision: 24,
    scale: 8,
    nullable: true,
    transformer: new DecimalTransformer(8),
  })
  bonusQuantity: Decimal | null;

  /** Custo total agregado pela bonificação; default 0 (caso mais comum no Brasil). */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  bonusCostValue: Decimal | null;

  // DIVIDEND / JCP
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  totalAmount: Decimal | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  /**
   * Lote de importação que criou este registro, ou null se foi cadastrado
   * à mão. É o que permite desfazer uma importação inteira — inclusive os
   * cadastros que ela inventou a partir de um mapeamento errado.
   */
  @Index('ix_operations_import_batch')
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

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
