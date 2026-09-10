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
import { Category } from '../../transactions/entities/category.entity';
import { Account } from '../../accounts/entities/account.entity';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

/**
 * O que uma regra de recorrência produz. Só receita e despesa: TRANSFER
 * ficou de fora da v1 porque transferência recorrente é aporte
 * programado, e aporte tem endereço próprio no ledger de investimentos.
 *
 * Enum PRÓPRIO, e não `TransactionKind` reaproveitado, pela mesma razão
 * que `categories_type_enum` e `transactions_type_enum` sempre foram
 * tipos distintos: se um dia `TRANSFER` entrar aqui, o banco tem que ser
 * quem decide, não um valor que vazou de outro enum.
 */
export enum RecurrenceKind {
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
}

/**
 * Por que a regra é uma TABELA, e não "um lançamento que se repete".
 *
 * A tentação era reusar `parentTransactionId`, que o parcelamento já usa
 * para amarrar N linhas. Foi MEDIDO contra Postgres 16 em 10/09/2026, e
 * as duas medições derrubaram a ideia:
 *
 *  - a FK auto-referente de `transactions` é `ON DELETE CASCADE`: apagar
 *    o "pai" levou junto as ocorrências JÁ PAGAS. Sobraram zero linhas.
 *    Apagar a regra passaria a apagar histórico, sem desfazer;
 *  - soft-deletar o pai deixou 3 filhos VIVOS apontando para uma linha
 *    que o TypeORM não devolve mais — o defeito do `listPositions` na
 *    letra, agora na lista de lançamentos.
 *
 * Some-se que `installmentNumber` e `installmentTotal` são `NOT NULL
 * default 1`: uma série SEM FIM não tem total que caiba ali, e
 * `updateSeries` ancora por `installmentNumber`, que viraria um contador
 * sintético crescendo para sempre.
 *
 * ---
 * E POR QUE AS OCORRÊNCIAS SÃO LINHAS DE VERDADE, NÃO DERIVADAS NA LEITURA
 *
 * O app inteiro é SQL sobre `transactions`: o saldo lê `PAID`, a fatura
 * agrupa por (`accountId`, `competenceDate`), o `spent` do orçamento
 * agrupa por `categoryId`, o `byCategory` seleciona `type = EXPENSE`.
 * Ocorrência virtual não pode ser paga (`/pay` grava `status` e `paidAt`
 * NUMA LINHA), não pode ser editada sozinha e não entra em fatura.
 * Derivar significaria ou ensinar recorrência a cada agregado — N lugares
 * para esquecer — ou materializar no pagamento, que é materializar com um
 * estado a mais.
 *
 * A regra da casa ("saldo é derivado, nunca materializado") NÃO se aplica
 * aqui, e a diferença é a que importa: lá o número é FUNÇÃO de linhas que
 * já existem; aqui a linha É o fato. O que continua valendo é o inverso —
 * uma projeção de caixa ALÉM do horizonte é leitura pura e deve ser
 * derivada da regra sem gravar nada.
 */
@Check(
  'chk_recurrence_rules_shape',
  `"intervalMonths" >= 1 AND "intervalMonths" <= 12 AND "amount" > 0 AND NOT ("endDate" IS NOT NULL AND "maxOccurrences" IS NOT NULL) AND ("maxOccurrences" IS NULL OR "maxOccurrences" >= 1) AND ("endDate" IS NULL OR "endDate" >= "startDate")`,
)
@Entity('recurrence_rules')
@Index('ix_recurrence_rules_user', ['userId'])
export class RecurrenceRule {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'enum', enum: RecurrenceKind })
  type: RecurrenceKind;

  /**
   * O valor de CADA ocorrência, e o único que existe: a v1 é de valor
   * FIXO.
   *
   * ⚠️ CONTA DE LUZ É ATENDIDA POR ESTIMATIVA, NÃO POR VALOR NULO. Foi
   * medido em 10/09/2026 que `transactions.amount` é `NOT NULL`, e
   * torná-lo nulável atravessaria todo `SUM` do projeto — o saldo, a
   * fatura, o `spent`, o `byCategory` e a conferência `closes` —, com o
   * agravante de que `SUM` ignora NULL em silêncio, que é a pior forma
   * de esse custo aparecer.
   *
   * O fluxo da conta de luz passa a ser: a ocorrência nasce PENDING com
   * este valor, o dono abre, corrige para o valor da fatura e paga. O
   * número nunca é inventado pelo app — é o que o DONO digitou ao criar a
   * regra.
   *
   * O que isso deixa de fora, declarado: não há "repete o valor do mês
   * passado", não há ocorrência sem valor, e um mês ainda não conferido
   * entra em `expense.total` e no `spent` do orçamento com um valor que é
   * palpite. Os totais PENDING já misturam certo e projetado; esta é a
   * primeira vez que a linha nasce sem um evento por trás.
   */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    transformer: new DecimalTransformer(),
  })
  amount: Decimal;

  @Column({ type: 'varchar', length: 160 })
  description: string;

  /**
   * NOT NULL, ao contrário de `transactions.categoryId`.
   *
   * Lá a coluna é nulável porque a FK é `ON DELETE SET NULL` e o
   * `categoryNameSnapshot` sustenta a linha órfã. Aqui não há snapshot que
   * salve: uma regra sem categoria não sabe gerar a ocorrência seguinte,
   * porque `POST /transactions` exige categoria. Regra órfã seria uma
   * regra que só falha no próximo mês.
   *
   * A FK é RESTRICT, e ela NÃO é a proteção — `softDelete` é UPDATE de
   * `deletedAt` e não dispara FK nenhuma, como este projeto já registrou.
   * Quem protege é a contagem no `CategoriesService.remove`. O RESTRICT
   * só decide o hard delete de `DELETE /users/me`, e por isso
   * `recurrence_rules` entra em `DELETION_ORDER` ANTES de `categories`.
   */
  @Column({ type: 'int' })
  categoryId: number;

  @ManyToOne(() => Category, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'categoryId' })
  category: Category;

  /** Mesma história do `categoryId`: NOT NULL, RESTRICT, guarda no service. */
  @Column({ type: 'int' })
  accountId: number;

  @ManyToOne(() => Account, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'accountId' })
  account: Account;

  /**
   * Passo entre ocorrências, em MESES. `1` é mensal e `12` é anual, e a
   * v1 aceita só esses dois.
   *
   * É um INTEIRO e não um enum de propósito: enum novo custaria um tipo
   * no Postgres e a armadilha do Bloco 4a a cada valor acrescentado,
   * enquanto o inteiro deixa "trimestral" ser uma linha de DTO no dia em
   * que alguém pedir. O CHECK aceita 1..12 para não recusar no banco o
   * que é só decisão de produto.
   *
   * ⚠️ SEMANAL E QUINZENAL NÃO CABEM AQUI, e não é limitação do CHECK: o
   * passo deles não é mês nenhum. Exigiriam uma segunda coluna de UNIDADE
   * e uma competência que deixaria de ser "um por mês" — e a competência
   * é mensal em todo o resto do app (fatura, orçamento, resumo). Ficam
   * fora da v1 por isso, não por esquecimento.
   */
  @Column({ type: 'int' })
  intervalMonths: number;

  /**
   * A data da PRIMEIRA ocorrência, e a âncora de todas as outras:
   * `addMonths(startDate, i * intervalMonths)`, sempre a partir do
   * ORIGINAL e nunca da anterior — é o que impede o drift de
   * 31/01 -> 28/02 -> 28/03 que o parcelamento já evita do mesmo jeito.
   *
   * Em regra de CARTÃO o dia importa: ele é a data da COMPRA, e é ela que
   * a regra de fechamento consome. Em conta de caixa o que vale é o mês.
   */
  @Column({ type: 'date' })
  startDate: string;

  /**
   * Vencimento da primeira ocorrência. As seguintes saem de
   * `addMonths(firstDueDate, i * intervalMonths)`.
   *
   * NULO EM REGRA DE CARTÃO, e é a única forma de nulo que esta coluna
   * tem: lá o vencimento é DERIVADO do fechamento, e aceitar um informado
   * pelo cliente deixaria a ocorrência vencendo num dia que a fatura não
   * escolheu — o mesmo motivo pelo qual `POST /transactions` recusa
   * cartão.
   *
   * O CHECK do banco NÃO consegue exigir os dois sentidos, porque saber
   * se a conta é cartão exige olhar OUTRA tabela. Quem garante é
   * `RecurrencesService`, nos dois sentidos, e há teste.
   */
  @Column({ type: 'date', nullable: true })
  firstDueDate: string | null;

  /**
   * As TRÊS formas de fim, guardadas como o dono as disse.
   *
   * `endDate` preenchida = "até dezembro"; `maxOccurrences` preenchida =
   * "12 vezes"; as duas nulas = SEM FIM. O CHECK garante que nunca as
   * duas ao mesmo tempo.
   *
   * Converter "12 vezes" numa data no cadastro seria mais simples e foi
   * recusado: congelaria a conta e perderia a intenção no dia em que o
   * início mudasse. O fim por contagem é DERIVADO do índice
   * (`i < maxOccurrences`), sem contador materializado — contador
   * separado discordaria da série na primeira ocorrência excluída à mão.
   */
  @Column({ type: 'date', nullable: true })
  endDate: string | null;

  @Column({ type: 'int', nullable: true })
  maxOccurrences: number | null;

  /**
   * Até que competência a série já foi gerada. Nulo = nada gerado ainda.
   *
   * É o `coveredThrough` do `index_rate_coverage` deste bloco, e existe
   * pela MESMA razão, palavra por palavra: ausência de linha num mês
   * significa duas coisas incompatíveis — a regra acabou, ou nunca foi
   * gerada até ali. Não é dedutível das linhas.
   *
   * ⚠️ Concorrência, e ela é segura POR DIREÇÃO: dois top-ups simultâneos
   * gravam cada um o seu, e o último pode registrar uma janela mais
   * ESTREITA do que as linhas que já existem. O efeito é um top-up a mais
   * na leitura seguinte, que não insere nada (`ON CONFLICT DO NOTHING`).
   * O contrário — janela mais LARGA do que o gerado — nunca acontece,
   * porque só é gravada DEPOIS do insert. Estreitar se conserta sozinho;
   * alargar deixaria um mês sem nascer para sempre.
   */
  @Column({ type: 'date', nullable: true })
  materializedThrough: string | null;

  /**
   * Quando a regra parou de gerar sozinha, e por quê.
   *
   * O gerador roda sem ninguém olhando, e conta e categoria ARQUIVADAS
   * não recebem lançamento novo — isso é regra de SERVIDOR, não de tela.
   * Uma regra que continuasse gerando furaria as duas guardas por uma
   * porta que nenhuma tela abre.
   *
   * Suspender é a única saída que não mente: gerar assim mesmo fura a
   * regra, e estourar no meio de um `GET` derrubaria a lista de
   * lançamentos por causa de uma regra. Ela para, DIZ que parou e diz o
   * motivo — e voltar é ato explícito (`/resume`), nunca silencioso: se
   * voltasse sozinha ao desarquivar a conta, meses de ocorrências
   * apareceriam de uma vez sem ninguém ter pedido.
   */
  @Column({ type: 'timestamptz', nullable: true })
  suspendedAt: Date | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  suspendedReason: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /**
   * A regra é soft-deletada e as ocorrências PASSADAS ficam, COM o
   * vínculo — nunca órfãs. `recurrenceId` é de onde a linha veio, e
   * nulá-lo perderia "esta despesa era o aluguel" e tornaria uma regra
   * recriada depois indistinguível da antiga.
   *
   * ⚠️ CONSEQUÊNCIA DIRETA, e este projeto já a pagou uma vez: toda
   * leitura que JUNTA a regra precisa de `withDeleted: true`. Sem isso
   * uma regra apagada derruba a lista de lançamentos inteira — é o
   * defeito da corretora apagada derrubando `listPositions` e o dashboard
   * junto, na letra.
   */
  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
