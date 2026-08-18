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
import { User } from '../../users/entities/user.entity';
import { Asset } from '../../assets/entities/asset.entity';
import { Custodian } from '../../custodians/entities/custodian.entity';
import { Wallet } from './wallet.entity';

/**
 * A qual carteira pertence o par (assetId, custodianId) — ou seja, uma
 * posição inteira. O unique em (userId, assetId, custodianId) é o coração
 * do desenho da Fase 6b, não um detalhe de integridade:
 *
 * A carteira particiona POSIÇÕES INTEIRAS, nunca reparte uma posição por
 * dentro. Se o mesmo par pudesse estar em duas carteiras, uma venda teria
 * que escolher de qual carteira saíram as cotas — e isso obrigaria o
 * cálculo de posição a enxergar walletId, fragmentando preço médio e base
 * de custo fiscal por um rótulo organizacional. O unique index impede isso
 * estruturalmente, em vez de depender de disciplina no service.
 *
 * Consequência aceita conscientemente: as mesmas 100 PETR4 na mesma
 * corretora não podem ser divididas entre duas carteiras. Para separar,
 * é preciso separar por corretora.
 *
 * A atribuição é metadado: criá-la, alterá-la ou transferi-la NÃO é evento
 * financeiro nem tributável, e não toca em quantidade, preço médio ou
 * qualquer apuração.
 */
@Entity('position_wallet_assignments')
@Index('uq_pos_wallet_assignment_pair', ['userId', 'assetId', 'custodianId'], {
  unique: true,
})
@Index('ix_pos_wallet_assignment_wallet', ['userId', 'walletId'])
export class PositionWalletAssignment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'uuid' })
  assetId: string;

  @ManyToOne(() => Asset, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'assetId' })
  asset: Asset;

  @Column({ type: 'uuid' })
  custodianId: string;

  @ManyToOne(() => Custodian, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'custodianId' })
  custodian: Custodian;

  @Column({ type: 'uuid' })
  walletId: string;

  @ManyToOne(() => Wallet, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'walletId' })
  wallet: Wallet;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
