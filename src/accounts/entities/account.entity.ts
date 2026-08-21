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
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

export enum AccountType {
  CHECKING = 'CHECKING',
  SAVINGS = 'SAVINGS',
  CASH = 'CASH',
}

/**
 * Conta de caixa: onde o dinheiro do fluxo REALMENTE está.
 *
 * Existe para responder "quanto eu tenho agora", que é a primeira pergunta
 * de qualquer controle de caixa e que o Aloca não sabia responder — ele
 * respondia "quanto entrou e quanto saiu no mês", que é outra coisa.
 *
 * Eixo diferente do `Custodian`, que ficou no módulo de investimentos:
 * custodiante guarda ATIVO (posição em ação, cota de fundo, aplicação de
 * renda fixa) e o saldo dele é patrimônio calculado por preço médio;
 * conta guarda DINHEIRO e o saldo dela é soma de lançamentos. Não são o
 * mesmo objeto com nomes diferentes, e juntá-los faria a apuração de IR
 * conversar com pagamento de conta de luz.
 */
@Entity('accounts')
@Index('uq_accounts_user_name', ['userId', 'name'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class Account {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'enum', enum: AccountType })
  type: AccountType;

  /**
   * Saldo informado pelo dono em `initialDate` — o número que o banco
   * mostrava naquele dia. É o único valor de caixa que o sistema NÃO
   * deriva, e por isso é o único que ele precisa perguntar.
   *
   * ACEITA NEGATIVO, de propósito: conta corrente no cheque especial é
   * fato do mundo, e proibir o sinal só faria a pessoa mentir no cadastro.
   *
   * Só é editável enquanto a conta não tiver nenhum lançamento — ver
   * `AccountsService.update`.
   */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  initialBalance: Decimal;

  /**
   * Data a que o `initialBalance` se refere. O saldo atual é ele mais os
   * lançamentos PAGOS de `initialDate` em diante — nunca materializado,
   * sempre derivado (ver `AccountBalanceService`).
   *
   * REGRA PARA O FUTURO, e ela vale mesmo depois que este projeto tiver
   * histórico de verdade: se um dia existir lançamento ANTERIOR ao saldo
   * inicial (importação de extrato retroativo, por exemplo), a correção
   * NÃO é mexer nesta data. É gravar um lançamento explícito de ajuste,
   * com descrição própria, para que a diferença fique visível na lista em
   * vez de embutida num campo que ninguém revisita. Diferença silenciosa
   * em saldo é exatamente o tipo de erro que o resto do projeto foi
   * construído para não cometer — e é por isso que o saldo devolvido
   * denuncia o que ficou de fora, em `disregardedBeforeInitialDate`.
   */
  @Column({ type: 'date' })
  initialDate: string;

  /**
   * Arquivamento: `null` = ativa. Mesmo desenho de `Category.archivedAt` —
   * conta arquivada some da seleção de lançamentos novos e continua
   * valendo no histórico, que é o meio-termo entre "usar" e "excluir".
   *
   * Guarda o INSTANTE, não um booleano: "quando parei de usar esta conta"
   * é informação que o booleano jogaria fora de graça.
   *
   * Fora da unique `uq_accounts_user_name`, também como em categorias:
   * arquivar não libera o nome, então desarquivar nunca falha por colisão.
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
