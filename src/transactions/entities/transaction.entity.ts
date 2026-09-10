import {
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import Decimal from 'decimal.js';
import { User } from '../../users/entities/user.entity';
import { Category, TransactionType } from './category.entity';
import { Account } from '../../accounts/entities/account.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';
import { RecurrenceRule } from '../../recurrences/entities/recurrence-rule.entity';

export { TransactionType };

/**
 * O que a linha de `transactions` REPRESENTA.
 *
 * Superconjunto de `TransactionType` (que é o tipo da CATEGORIA), e enum
 * separado de propósito, em TS e no Postgres — `categories_type_enum` e
 * `transactions_type_enum` sempre foram tipos distintos. Se `TRANSFER`
 * entrasse no enum compartilhado, `POST /categories` passaria a aceitar
 * uma categoria de transferência, que o banco recusaria com 500.
 *
 * `TRANSFER` não é receita nem despesa: é o mesmo dinheiro mudando de
 * conta. Fica fora de todo total de receita/despesa e de todo relatório
 * de gasto por categoria — e fica por CONSTRUÇÃO, não por filtro que
 * alguém precise lembrar de manter: os agregados são montados
 * selecionando INCOME e EXPENSE, então quem não é nenhum dos dois nunca
 * entra.
 */
export enum TransactionKind {
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
  TRANSFER = 'TRANSFER',
}

/**
 * Ponte entre o tipo da categoria e o tipo do lançamento. São enums
 * distintos com valores que coincidem em INCOME/EXPENSE, e o TypeScript
 * recusa compará-los direto.
 */
export function matchesCategoryType(
  categoryType: TransactionType,
  kind: TransactionKind,
): boolean {
  return (categoryType as string) === (kind as string);
}

export enum TransactionStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  CANCELED = 'CANCELED',
}

/**
 * Ver a nota do CHECK em `account.entity.ts`: declarado na entity para não
 * sumir numa recriação de schema.
 *
 * TRÊS formas de linha, e o CASE é o que as mantém exclusivas:
 *
 *   - TRANSFER sem operação: as duas contas, diferentes, sem categoria.
 *   - TRANSFER com operação (Bloco 3c): exatamente UM lado em conta — o
 *     outro é o investimento, que não é conta nenhuma.
 *   - não-transferência: conta preenchida, sem destino, e aí ou é
 *     receita/despesa comum (sem operação, com snapshot de categoria) ou é
 *     o PROVENTO vinculado (Bloco 4b): `INCOME` com `operationId`, sem
 *     categoria.
 *
 * `EXPENSE` com `operationId` é impossível de propósito: não há evento de
 * ledger que tire dinheiro do caixa e não seja compra, e compra é TRANSFER.
 */
@Check(
  'chk_transactions_transfer_shape',
  `CASE WHEN "type" = 'TRANSFER' THEN "categoryId" IS NULL AND "categoryNameSnapshot" IS NULL AND (("operationId" IS NULL AND "accountId" IS NOT NULL AND "destinationAccountId" IS NOT NULL AND "destinationAccountId" <> "accountId") OR ("operationId" IS NOT NULL AND (("accountId" IS NULL) <> ("destinationAccountId" IS NULL)))) ELSE "destinationAccountId" IS NULL AND "accountId" IS NOT NULL AND (("operationId" IS NULL AND "categoryNameSnapshot" IS NOT NULL) OR ("operationId" IS NOT NULL AND "type" = 'INCOME' AND "categoryId" IS NULL AND "categoryNameSnapshot" IS NULL)) END`,
)
/**
 * A linha nascida de uma REGRA de recorrência, e o que ela não pode ser.
 *
 * Parcelamento e recorrência são as duas formas de "linha futura" deste
 * app, e são incompatíveis na MESMA linha: parcela 3/12 é um compromisso
 * único quebrado em competências, ocorrência é um evento que se repete
 * sem total. Se uma linha fosse as duas, `updateSeries` teria duas
 * âncoras discordando — `installmentNumber` de um lado, `competenceDate`
 * do outro — e a edição em lote pegaria um conjunto diferente conforme
 * qual ramo rodasse primeiro.
 *
 * `TRANSFER` fica de fora porque a v1 não tem regra de transferência, e
 * `operationId` porque a linha de operação PERTENCE à operação: ela já
 * responde 409 a toda escrita vinda de Lançamentos, e uma regra que a
 * gerasse criaria um dono a mais para a mesma linha.
 */
@Check(
  'chk_transactions_recurrence_shape',
  `"recurrenceId" IS NULL OR ("parentTransactionId" IS NULL AND "installmentNumber" = 1 AND "installmentTotal" = 1 AND "installmentPlanAmount" IS NULL AND "operationId" IS NULL AND "type" <> 'TRANSFER')`,
)
@Entity('transactions')
@Index('ix_tx_user_competence', ['userId', 'competenceDate'])
@Index('ix_tx_user_status_due', ['userId', 'status', 'dueDate'])
@Index('ix_tx_parent', ['parentTransactionId'])
@Index('ix_tx_user_account', ['userId', 'accountId'])
@Index('ix_tx_user_destination_account', ['userId', 'destinationAccountId'])
@Index('uq_transactions_operation', ['operationId'], {
  unique: true,
  where: '"operationId" IS NOT NULL AND "deletedAt" IS NULL',
})
/**
 * ⚠️ SEM O FILTRO DE `deletedAt`, AO CONTRÁRIO DE TODA OUTRA UNIQUE DESTE
 * SCHEMA — e a diferença foi MEDIDA, não escolhida por simetria.
 *
 * O top-up gera com `ON CONFLICT DO NOTHING`, então esta unique é o que
 * torna a geração idempotente: medido em 10/09/2026, a segunda geração
 * idêntica de 12 meses inseriu 0 linhas. É a mesma defesa que consertou o
 * 409 do relatório anual frio e o da cobertura do CDI, aplicada no
 * primeiro dia em vez de depois do defeito.
 *
 * COM o filtro `deletedAt IS NULL`, medido no mesmo dia: excluir a
 * ocorrência de janeiro e rodar o top-up RESSUSCITA janeiro — a linha
 * apagada deixa de ocupar a chave e o gerador acha que falta o mês.
 * "Excluí e reapareceu" é defeito de app de calendário, e a exclusão de
 * uma ocorrência tem que grudar.
 *
 * Sem o filtro, a linha soft-deletada é a LÁPIDE: medido, o top-up
 * seguinte inseriu 0 e o mês ficou com 1 linha e 0 vivas. O preço é que
 * um mês excluído não volta nem a pedido; a saída é lançar aquele mês à
 * mão, que é um lançamento comum.
 */
@Index(
  'uq_transactions_recurrence_competence',
  ['recurrenceId', 'competenceDate'],
  {
    unique: true,
    where: '"recurrenceId" IS NOT NULL',
  },
)
export class Transaction {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'enum', enum: TransactionKind })
  type: TransactionKind;

  @Column({
    type: 'enum',
    enum: TransactionStatus,
    default: TransactionStatus.PENDING,
  })
  status: TransactionStatus;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  amount: Decimal;

  @Column({ type: 'varchar', length: 160 })
  description: string;

  @Column({ type: 'int', nullable: true })
  categoryId: number | null;

  @ManyToOne(() => Category, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'categoryId' })
  category: Category | null;

  /**
   * Nulo em transferência, que não tem categoria para congelar, e no
   * PROVENTO vinculado (Bloco 4b), que também não tem — a classificação
   * dele é o ativo que pagou, e ela mora na operação.
   *
   * Em receita e despesa lançadas à mão continua sempre preenchido, e o
   * CHECK `chk_transactions_transfer_shape` garante os três casos.
   *
   * **Consequência de contrato**: `GET /transactions` passou a devolver
   * linhas `INCOME` com `categoryId` E `categoryNameSnapshot` nulos. Quem
   * assumir que toda receita tem categoria quebra nelas.
   */
  @Column({ type: 'varchar', length: 80, nullable: true })
  categoryNameSnapshot: string | null;

  /**
   * De onde o dinheiro sai ou para onde entra. OBRIGATÓRIO: lançamento sem
   * conta é lançamento que não move saldo nenhum, e era exatamente o que
   * impedia o Aloca de responder "quanto eu tenho agora".
   *
   * A FK é `ON DELETE CASCADE`, e não RESTRICT, de propósito. Quem protege
   * o histórico é o 409 de `AccountsService.remove` (conta com lançamento
   * não é excluível, arquiva-se). A ação da FK só decide o que acontece no
   * cascade de `DELETE /users/me`, e ali apagar as transações junto é o
   * comportamento certo — um RESTRICT aqui seria mais uma FK entre tabelas
   * irmãs capaz de derrubar aquele delete (ver 6h no CLAUDE.md).
   *
   * NULLABLE desde a ponte com investimento (Bloco 3c), e o invariante
   * não se perdeu — mudou de lugar. Toda receita e despesa continua
   * exigindo conta, e toda transferência exige pelo menos um lado em
   * conta; quem garante isso agora é o CHECK
   * `chk_transactions_transfer_shape`, não o tipo da coluna. É trocar uma
   * garantia estrutural por outra do mesmo nível, não abrir mão dela.
   *
   * O caso que exigiu a troca: numa VENDA de ativo, o dinheiro ENTRA numa
   * conta e sai do investimento, que não é conta nenhuma. O lado de fora
   * do caixa é representado pela ausência de conta mais o `operationId`
   * que diz para onde foi — nunca por uma conta fantasma "Investimentos".
   *
   * NÃO tem snapshot do nome, ao contrário de `categoryNameSnapshot`: a
   * conta nunca é excluída enquanto tiver lançamento, então o nome está
   * sempre alcançável pela relação. O snapshot da categoria existe porque
   * lá a exclusão é possível e o `SET NULL` deixa a transação órfã.
   */
  @Column({ type: 'int', nullable: true })
  accountId: number | null;

  @ManyToOne(() => Account, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'accountId' })
  account: Account;

  /**
   * Conta de DESTINO, preenchida só em `TRANSFER` — nela, `accountId` é a
   * origem.
   *
   * Transferência é UM registro, não duas linhas (débito e crédito)
   * ligadas por um id de grupo. Com duas linhas, o invariante "mover
   * dinheiro não cria nem destrói dinheiro" passaria a depender de o
   * código manter o par em sincronia: pagar uma perna e não a outra faz
   * dinheiro sumir, cancelar uma só faz dinheiro nascer. Com uma linha, o
   * invariante É a linha — um evento, um status, uma data de pagamento.
   *
   * O preço fica no cálculo de saldo, e é contido: a soma por conta passa
   * a rodar contra uma relação derivada onde a transferência aparece duas
   * vezes com sinais opostos (ver `AccountBalanceService`).
   *
   * A forma da linha é garantida pelo CHECK `chk_transactions_transfer_shape`:
   * transferência exige destino, destino diferente da origem e categoria
   * nula; não-transferência exige destino nulo. Transferência para si
   * mesma e despesa com destino são impossíveis no banco, não apenas
   * improváveis no service.
   */
  @Column({ type: 'int', nullable: true })
  destinationAccountId: number | null;

  /**
   * Operação de investimento que ORIGINOU este movimento de caixa.
   *
   * Comprar uma ação por R$ 5.000 registrava a operação no portfólio e
   * não debitava nada do caixa: o dinheiro aparecia parado na conta e
   * aplicado ao mesmo tempo. Esta coluna é a ponte entre os dois lados.
   *
   * Em COMPRA e VENDA a linha é uma TRANSFER com EXATAMENTE UM lado em
   * conta — o outro lado é o investimento:
   *
   *     Compra:  accountId = conta,  destinationAccountId = null
   *     Venda:   accountId = null,   destinationAccountId = conta
   *
   * É TRANSFER e nunca EXPENSE: aportar não é gastar. Se aparecesse como
   * despesa, o relatório de gasto por categoria ficaria inutilizável em
   * qualquer mês com aporte.
   *
   * ---
   * EM PROVENTO É `INCOME`, E A DIFERENÇA NÃO É ESTILO (Bloco 4b)
   *
   *     Dividendo/JCP:  accountId = conta,  destinationAccountId = null
   *
   * Compra e venda são o MESMO dinheiro mudando de lugar dentro do
   * patrimônio, e é isso que `TRANSFER` significa aqui. O provento não:
   * `PatrimonyService.getCurrentTotal` soma posições e renda fixa e nunca
   * `accounts`, então o caixa está FORA do patrimônio e o provento
   * atravessa a fronteira da carteira para dentro dele. Dinheiro que
   * atravessa para dentro do caixa é receita.
   *
   * A forma `TRANSFER` também caberia no CHECK e não exigiria migration
   * nenhuma — foi recusada de propósito: daria o saldo certo com o
   * significado errado, e o provento nunca apareceria em `income` do
   * resumo do mês nem na tela Início.
   *
   * Não há contagem dupla justamente porque o caixa não está em `V`: o
   * provento sai do patrimônio (entra em `netFlow` como saída, na DATA-EX)
   * e entra na receita do mês (na data de PAGAMENTO). São dois lados de um
   * evento, não duas contagens — e as duas datas são diferentes de
   * propósito, ver `OperationsService.cashMovementFields`.
   *
   * A linha PERTENCE À OPERAÇÃO, não ao usuário: nasce, muda e morre na
   * mesma transação de banco da operação, dentro do `OperationsService`, e
   * é imutável a partir da tela de Lançamentos (toda escrita responde 409
   * apontando a operação). Sem isso, mexer na operação deixaria o saldo
   * errado em silêncio.
   *
   * Coluna simples, SEM relação do TypeORM, de propósito: uma `ManyToOne`
   * aqui faria `Transaction` importar `Operation`, que já importa
   * `Transaction` para montar o movimento — import circular entre
   * entidades. O join vive no `OperationsService`, numa direção só.
   */
  @Column({ type: 'int', nullable: true })
  operationId: number | null;

  /**
   * A REGRA que gerou esta ocorrência, ou nulo se a linha foi lançada à
   * mão. Ver `RecurrenceRule` para por que a regra é tabela própria.
   *
   * A linha NÃO pertence à regra, e é aí que ela difere do movimento de
   * caixa de uma operação: a ocorrência é um lançamento comum em tudo —
   * paga, edita, cancela e exclui pelas rotas de sempre, sem 409. O que a
   * regra faz é FABRICAR a linha e, na edição em lote, alcançá-la; o que
   * ela nunca faz é reescrevê-la por conta própria.
   *
   * ⚠️ Sobrevive à exclusão da regra, de propósito: apagar a regra apaga
   * as ocorrências FUTURAS pendentes e deixa as passadas em pé, com este
   * vínculo intacto. Nulá-lo perderia "esta despesa era o aluguel".
   *
   * `ON DELETE SET NULL` só tem efeito no hard delete de
   * `DELETE /users/me` — e ali `transactions` já sai antes de
   * `recurrence_rules`, então na prática ele nunca dispara. A relação é
   * declarada (ao contrário de `operationId`) porque NÃO há ciclo:
   * `RecurrenceRule` não importa `Transaction`.
   */
  @Column({ type: 'int', nullable: true })
  recurrenceId: number | null;

  @ManyToOne(() => RecurrenceRule, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'recurrenceId' })
  recurrence: RecurrenceRule | null;

  @ManyToOne(() => Account, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'destinationAccountId' })
  destinationAccount: Account | null;

  @Column({ type: 'date' })
  competenceDate: string;

  @Column({ type: 'date' })
  dueDate: string;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ type: 'int', nullable: true })
  parentTransactionId: number | null;

  @ManyToOne(() => Transaction, (t) => t.installments, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn({ name: 'parentTransactionId' })
  parent: Transaction | null;

  @OneToMany(() => Transaction, (t) => t.parent)
  installments: Transaction[];

  @Column({ type: 'int', default: 1 })
  installmentNumber: number;

  @Column({ type: 'int', default: 1 })
  installmentTotal: number;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  installmentPlanAmount: Decimal | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
