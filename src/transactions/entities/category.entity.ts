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

export enum TransactionType {
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
}

@Entity('categories')
@Index('uq_categories_user_name_type', ['userId', 'name', 'type'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class Category {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'enum', enum: TransactionType })
  type: TransactionType;

  @Column({ type: 'varchar', length: 7, nullable: true })
  color: string | null;

  @Column({ type: 'varchar', length: 40, nullable: true })
  icon: string | null;

  /**
   * Categoria semeada no cadastro da conta (ver `default-categories.ts`).
   * Bloqueia SÓ a exclusão — renomear, recolorir e trocar o ícone seguem
   * liberados: uma "Mercado" semeada que o usuário renomeie para
   * "Supermercado" continua sendo dele. Quem quer se livrar de uma semeada
   * arquiva.
   */
  @Column({ type: 'boolean', default: false })
  isDefault: boolean;

  /**
   * Arquivamento: `null` = ativa. Categoria arquivada some da seleção de
   * lançamentos novos e continua valendo nos históricos — é o meio-termo
   * entre "usar" e "excluir", que é o que quase todo caso real pede.
   *
   * Guarda o INSTANTE, não um booleano, porque "quando parei de usar isso"
   * é informação que o booleano jogaria fora de graça.
   *
   * Não entra na unique `uq_categories_user_name_type`, de propósito:
   * arquivar NÃO libera o nome. Se liberasse, o desarquivar viraria uma
   * operação capaz de falhar (bastaria existir outra ativa com o mesmo
   * nome, criada nesse meio-tempo) e sem saída limpa. Mantendo o nome
   * reservado, desarquivar nunca falha.
   */
  @Column({ type: 'timestamptz', nullable: true })
  archivedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
