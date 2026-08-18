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
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';

/**
 * Carteira = pote com saldo exclusivo, para separar patrimônio por intenção
 * ("Reserva de emergência", "Aposentadoria"). Existe para resolver o
 * earmarking: sem ela, duas metas apontando para o patrimônio total contam
 * o mesmo real duas vezes.
 *
 * DECISÃO DE DESENHO — carteira é um eixo ORGANIZACIONAL, ortogonal ao
 * Custodian, que é um eixo FACTUAL (onde o papel está de fato depositado).
 * Disso decorre, por decisão e não por omissão:
 *
 *   - Nenhum cálculo fiscal enxerga walletId. Apuração de IR é fato sobre o
 *     que aconteceu, não sobre como o usuário rotulou o dinheiro. A isenção
 *     mensal (20k ações / 35k cripto) é apurada por usuário; deixar a
 *     carteira entrar aí mudaria base de cálculo e produziria apuração
 *     errada perante a Receita.
 *   - Nenhuma validação de custódia enxerga walletId. Bloqueio de venda
 *     acima do disponível é fato sobre a corretora; a carteira não pode
 *     inventar uma restrição que a corretora não impõe.
 *   - Preço médio nunca é segregado por carteira (ver
 *     position-calculator.util.ts).
 *
 * Isso NÃO é uma lacuna a ser corrigida depois. Ver também
 * position_wallet_assignments, cujo invariante (um par asset+custodian
 * pertence a exatamente uma carteira) é o que torna as três regras acima
 * sustentáveis ao mesmo tempo.
 */
@Entity('wallets')
@Index('uq_wallets_user_name', ['userId', 'name'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
@Index('uq_wallets_user_default', ['userId'], {
  unique: true,
  where: '"isDefault" = true AND "deletedAt" IS NULL',
})
export class Wallet {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  /** A "Principal", criada no cadastro do usuário. Uma por usuário; não pode ser apagada. */
  @Column({ type: 'boolean', default: false })
  isDefault: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /** Soft delete apenas — atribuições e aplicações referenciam a carteira. */
  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;

  /**
   * Patrimônio da carteira. NÃO é coluna: é calculado sob demanda e só vem
   * preenchido em `GET /wallets?includeTotals=true` — nas demais leituras a
   * propriedade fica `undefined` e nem aparece na resposta.
   *
   * `@ResponseScale` está aqui porque o resolvedor de escala procura primeiro
   * a declaração e só depois o metadata da coluna; sem coluna, sem a
   * declaração o valor cairia no default de dinheiro por acaso, e não por
   * decisão. Declarado junto do campo, evita também a duplicação de uma
   * classe de view que derivaria da entity com o tempo.
   *
   * Base do valor: a mesma de `PatrimonyService.getTotalByWallet` — posições
   * a CUSTO e renda fixa a mercado-modelo. É base mista, igual à do
   * `totalPatrimony`; a ressalva está no Swagger do endpoint.
   */
  @ResponseScale(MONEY_SCALE)
  totalValue?: Decimal;
}
