import {
  Check,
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
import { Custodian } from '../../custodians/entities/custodian.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

export enum FixedIncomePaperType {
  CDB = 'CDB',
  LCI = 'LCI',
  LCA = 'LCA',
}

export enum FixedIncomeIndexType {
  CDI = 'CDI',
  IPCA = 'IPCA',
  PREFIXADO = 'PREFIXADO',
}

/**
 * COMO a taxa da aplicação é conhecida. Os dois modos coexistem em
 * definitivo — `RESOLVED` não é legado a ser migrado.
 *
 * Converter uma linha `RESOLVED` para `INDEXED` é IMPOSSÍVEL sem inventar
 * número: um CDB gravado como 13,65% a.a. não diz se foi contratado a
 * 110% ou a 115% do CDI, e o percentual não sai da taxa efetiva sem saber
 * a série da época. Qualquer backfill aqui seria chute com aparência de
 * correção — por isso não existe nenhum.
 */
export enum FixedIncomeRateMode {
  /**
   * A taxa efetiva anualizada foi informada já resolvida. É o modo de tudo
   * que existia antes do CDI indexado, e continua sendo o modo certo de
   * PREFIXADO para sempre: papel prefixado não tem indexador a resolver.
   */
  RESOLVED = 'RESOLVED',
  /**
   * O contrato é um PERCENTUAL do indexador ("115% do CDI") e o sistema
   * resolve o rendimento pela série real do período, dia útil a dia útil.
   */
  INDEXED = 'INDEXED',
}

export enum FixedIncomeStatus {
  ATIVA = 'ATIVA',
  RESGATADA = 'RESGATADA',
}

/** Ver a nota do CHECK em `account.entity.ts`: declarado na entity para não sumir numa recriação de schema. */
@Check(
  'chk_fixed_income_rate_shape',
  `CASE WHEN "rateMode" = 'RESOLVED' THEN "contractedRate" IS NOT NULL AND "indexPercentage" IS NULL ELSE "contractedRate" IS NULL AND "indexPercentage" IS NOT NULL AND "indexType" = 'CDI' END`,
)
@Entity('fixed_income_applications')
@Index('ix_fixed_income_user_status', ['userId', 'status'])
export class FixedIncomeApplication {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'int' })
  custodianId: number;

  @ManyToOne(() => Custodian, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'custodianId' })
  custodian: Custodian;

  @Column({ type: 'enum', enum: FixedIncomePaperType })
  paperType: FixedIncomePaperType;

  /**
   * Em `RESOLVED` continua sendo metadado informativo: o cálculo usa a
   * taxa efetiva e não consulta indexador nenhum.
   *
   * Em `INDEXED` passa a DIRIGIR o cálculo, e por isso o CHECK do banco só
   * aceita `CDI` nesse modo — Selic e IPCA ficaram fora do escopo mínimo,
   * e uma linha `INDEXED` com indexador que o código não sabe apurar
   * estouraria em toda leitura.
   */
  @Column({ type: 'enum', enum: FixedIncomeIndexType })
  indexType: FixedIncomeIndexType;

  @Column({
    type: 'enum',
    enum: FixedIncomeRateMode,
    default: FixedIncomeRateMode.RESOLVED,
  })
  rateMode: FixedIncomeRateMode;

  /**
   * Taxa efetiva anualizada já resolvida (% ao ano), ex: 13.65 = 13.65% a.a.
   * Preenchida SÓ em `rateMode = RESOLVED`, e nula em `INDEXED` — o CHECK
   * `chk_fixed_income_rate_shape` garante os dois sentidos.
   *
   * ESTE CAMPO NÃO VIROU "percentual do indexador", e a distinção é o
   * ponto: 115 aqui significaria 115% ao ano numa coluna cujas linhas
   * antigas querem dizer outra coisa. Mudar o significado de coluna já
   * gravada é o defeito que o `basis` do snapshot existe para não repetir.
   * O percentual mora em `indexPercentage`, que é campo novo.
   */
  @Column({
    type: 'numeric',
    precision: 7,
    scale: 4,
    nullable: true,
    transformer: new DecimalTransformer(4),
  })
  contractedRate: Decimal | null;

  /**
   * Percentual do indexador contratado (ex: 115.0000 = 115% do CDI).
   * Preenchido só em `rateMode = INDEXED`.
   *
   * Não é taxa: sozinho não diz quanto rende. O rendimento sai do
   * produtório da série real do período, e por isso um mesmo 115% do CDI
   * rende diferente em dois anos diferentes — que é justamente o que a
   * taxa efetiva informada à mão não conseguia representar.
   */
  @Column({
    type: 'numeric',
    precision: 7,
    scale: 4,
    nullable: true,
    transformer: new DecimalTransformer(4),
  })
  indexPercentage: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  principal: Decimal;

  @Column({ type: 'date' })
  applicationDate: string;

  @Column({
    type: 'enum',
    enum: FixedIncomeStatus,
    default: FixedIncomeStatus.ATIVA,
  })
  status: FixedIncomeStatus;

  @Column({ type: 'date', nullable: true })
  redemptionDate: string | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  grossRedemptionValue: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  iofWithheld: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  irWithheld: Decimal | null;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  netRedemptionValue: Decimal | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
