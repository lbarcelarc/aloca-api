import {
  Check,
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
 * COMO a linha foi valorizada, gravado JUNTO com o valor.
 *
 * Sem isto, uma linha MARKET de AÇÃO com metade das posições cotadas e
 * metade caída a custo é indistinguível de uma inteiramente cotada — o
 * número é o mesmo e nada o acompanha. A composição existia só no caminho
 * vivo (`PatrimonyComposition`), então a SÉRIE, que é justamente o que
 * fica, era o único lugar do projeto que apresentava total de patrimônio
 * sem dizer de que ele é feito.
 *
 * `MISTA` é o caso que um rótulo único não expressa, e é o mais comum:
 * basta um papel sem cotação na classe.
 */
export enum SnapshotValuation {
  /** Preço de mercado do provedor. */
  MARKET = 'MARKET',
  /** Custo de aquisição — em basis COST sempre, em MARKET quando falta preço. */
  COST = 'COST',
  /** Renda fixa: juros compostos até o corte. Exato, mas não é preço. */
  MODEL = 'MODEL',
  /** Parte a mercado, parte a custo (ou a modelo). */
  MISTA = 'MISTA',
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
// O CHECK e não um enum de Postgres: valor novo em enum existente não pode
// ser usado na mesma transação que o cria, e migration que falha derruba o
// start inteiro. É a armadilha que o Bloco 4a pagou uma vez.
@Check(
  'chk_patrimony_snapshot_valuation',
  `"valuation" IN ('MARKET', 'COST', 'MODEL', 'MISTA')`,
)
@Index(
  'uq_patrimony_snapshot',
  ['userId', 'referenceMonth', 'basis', 'assetClass'],
  {
    unique: true,
  },
)
export class PatrimonySnapshot {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  userId: number;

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
   * Como ESTA classe foi valorizada neste mês. Ver `SnapshotValuation`.
   *
   * `varchar` com CHECK, não `enum` de Postgres — a razão está no
   * decorator `@Check` acima.
   */
  @Column({ type: 'varchar', length: 8, default: SnapshotValuation.COST })
  valuation: SnapshotValuation;

  /** Posições da classe que entraram com preço do provedor. */
  @Column({ type: 'int', default: 0 })
  pricedPositions: number;

  /**
   * Posições da classe que entraram A CUSTO por falta de preço.
   *
   * Junto com `pricedPositions` é o que torna `MISTA` legível: "3 de 5
   * cotadas" diz o quanto do número é preço e o quanto é custo, que o
   * rótulo sozinho não diz.
   */
  @Column({ type: 'int', default: 0 })
  positionsAtCost: number;

  /**
   * De que data é o PREÇO usado — e ele não é o corte.
   *
   * A linha já tinha `capturedAt` (quando foi escrita) e o corte do mês é
   * derivável de `referenceMonth`. Faltava a terceira data, que é a que
   * decide se o ponto é bom: capturar julho no dia 14 de setembro aplica o
   * preço de 14/09 à quantidade de 31/07, e nada na linha dizia isso. Nulo
   * em COST (não há preço) e nas linhas gravadas antes deste campo
   * existir.
   */
  @Column({ type: 'date', nullable: true })
  priceAsOf: string | null;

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
