import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

export enum ImportSource {
  /** Relatório de negociação da Área do Investidor da B3. */
  B3_NEGOTIATION = 'B3_NEGOTIATION',
}

/**
 * Lote de importação: a unidade que se desfaz.
 *
 * Existe porque o primeiro import vai sair errado. Mapear coluna trocada
 * ou classe de ativo errada é o caso ESPERADO, não a exceção, e sem lote
 * a única saída seria limpar o banco — que é o que já aconteceu neste
 * projeto e o que não pode acontecer depois que houver dado real.
 *
 * `undoneAt` marca o lote desfeito em vez de apagá-lo: saber que uma
 * importação foi tentada e revertida é informação, e é ela que libera o
 * `fileHash` para uma segunda tentativa com o mesmo arquivo.
 */
@Entity('import_batches')
@Index('uq_import_batches_file', ['userId', 'fileHash'], {
  unique: true,
  where: '"undoneAt" IS NULL',
})
export class ImportBatch {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'enum', enum: ImportSource })
  source: ImportSource;

  @Column({ type: 'varchar', length: 260 })
  fileName: string;

  /**
   * sha256 do arquivo cru. Duas funções: recusar o mesmo arquivo duas
   * vezes (unique parcial acima) e amarrar o `confirm` ao arquivo que foi
   * conferido no preview — a API é stateless, o arquivo é reenviado, e sem
   * o hash nada garantiria que é o mesmo.
   */
  @Column({ type: 'char', length: 64 })
  fileHash: string;

  /** Linhas de dado do arquivo, antes de qualquer descarte. */
  @Column({ type: 'int' })
  rowCount: number;

  /** Operações efetivamente criadas (o resto foi duplicata ignorada). */
  @Column({ type: 'int' })
  operationCount: number;

  @Column({ type: 'timestamptz', nullable: true })
  undoneAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
