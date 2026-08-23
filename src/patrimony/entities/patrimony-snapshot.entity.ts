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
import { AssetClass } from '../../assets/entities/asset.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

/**
 * A NATUREZA do número, e não um detalhe de configuração.
 *
 * Existe desde a primeira linha gravada, com `MARKET` já no enum e já na
 * unique, mesmo sem cotação no sistema. A razão é que não há conserto
 * retroativo: no dia em que o market-data existir, uma série sem este
 * campo passaria a misturar "quanto custou" com "quanto vale", e não
 * haveria como separar os pontos antigos — ninguém saberia dizer qual era
 * qual.
 */
export enum PatrimonyBasis {
  /** Custo de aquisição. Renda fixa entra pelo PRINCIPAL aplicado. */
  COST = 'COST',
  /** Preço de mercado. Ainda impossível: não há cotação no sistema. */
  MARKET = 'MARKET',
}

/**
 * Foto do patrimônio no fechamento de um mês, por classe de ativo.
 *
 * O app inteiro mostra o estado de AGORA; a pergunta que se faz todo mês
 * é "estou melhorando", que é sobre a série. Guardar é barato.
 *
 * O valor é calculado COM DATA DE CORTE (último dia do mês de
 * referência), nunca "o estado no momento em que o job rodou". Se fosse o
 * segundo, rodar o disparo no dia 5 gravaria o mês anterior com as
 * compras dos dias 1 a 5 dentro — e como o serviço hiberna no free tier,
 * não existe a opção de capturar à meia-noite da virada.
 *
 * Uma linha por (mês, base, classe), com as QUATRO classes gravadas todo
 * mês, zeros inclusive: classe zerada precisa ser uma linha com 0, não
 * ausência de linha. Num gráfico, ausência vira lacuna interpolada e
 * esconde justamente a queda que se quer ver.
 */
@Entity('patrimony_snapshots')
@Index(
  'uq_patrimony_snapshot',
  ['userId', 'referenceMonth', 'basis', 'assetClass'],
  {
    unique: true,
  },
)
export class PatrimonySnapshot {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /** Primeiro dia do mês de referência. O corte é o ÚLTIMO dia dele. */
  @Column({ type: 'date' })
  referenceMonth: string;

  @Column({ type: 'enum', enum: PatrimonyBasis })
  basis: PatrimonyBasis;

  @Column({ type: 'enum', enum: AssetClass })
  assetClass: AssetClass;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  value: Decimal;

  /**
   * QUANDO a linha foi gravada — diferente do mês a que se refere, e a
   * distância entre os dois é informação: um snapshot de janeiro gravado
   * em agosto veio de backfill, não do fechamento.
   */
  @Column({ type: 'timestamptz' })
  capturedAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
