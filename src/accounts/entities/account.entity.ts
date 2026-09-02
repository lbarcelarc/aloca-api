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
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

export enum AccountType {
  CHECKING = 'CHECKING',
  SAVINGS = 'SAVINGS',
  CASH = 'CASH',
  CREDIT_CARD = 'CREDIT_CARD',
}

/**
 * Cartão é conta, e não entidade própria, por uma razão estrutural: o
 * pagamento da fatura é uma transferência banco -> cartão, e o CHECK
 * `chk_transactions_transfer_shape` já exige que os dois lados de uma
 * transferência sem operação sejam CONTAS. Com o cartão fora de
 * `accounts`, aquele CHECK teria que ganhar um terceiro formato (como
 * ganhou no Bloco 3c para o investimento) e o `UNION ALL` do
 * `AccountBalanceService` um terceiro braço. Cartão como conta custa duas
 * colunas; cartão como entidade própria custa a constraint mais delicada
 * do sistema.
 *
 * O saldo de um cartão é a fórmula que já existe, sem uma linha nova: as
 * compras entram como despesa PAGA e o pagamento da fatura entra como
 * transferência recebida, então `currentBalance` é a DÍVIDA em aberto,
 * negativa. Por isso ele fica FORA do `totalBalance` de
 * `GET /accounts/summary`, que responde "quanto eu tenho agora" — somar
 * dívida ali transformaria o número herói em patrimônio líquido, em
 * silêncio.
 */
export function isCreditCard(account: { type: AccountType }): boolean {
  return account.type === AccountType.CREDIT_CARD;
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
/**
 * O CHECK é declarado AQUI, e não só em SQL de migration.
 *
 * Ele nasceu como SQL cru no Bloco 4a, e por isso o `synchronize` do
 * TypeORM — que só conhece o que a entity declara — não o produzia.
 * Quando o schema foi recriado na troca de uuid por inteiro, o dump veio
 * sem os CHECKs e a garantia teria sumido em silêncio. Declarado na
 * entity, ele viaja com o modelo: qualquer recriação futura o leva junto.
 */
@Check(
  'chk_accounts_credit_card_shape',
  `CASE WHEN "type" = 'CREDIT_CARD' THEN "closingDay" IS NOT NULL AND "dueDay" IS NOT NULL AND "closingDay" BETWEEN 1 AND 31 AND "dueDay" BETWEEN 1 AND 31 AND ("creditLimit" IS NULL OR "creditLimit" > 0) ELSE "closingDay" IS NULL AND "dueDay" IS NULL AND "creditLimit" IS NULL END`,
)
@Entity('accounts')
@Index('uq_accounts_user_name', ['userId', 'name'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class Account {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'enum', enum: AccountType })
  type: AccountType;

  /**
   * Dia do FECHAMENTO da fatura. Não nulo apenas em `CREDIT_CARD`, e o
   * CHECK `chk_accounts_credit_card_shape` garante os dois sentidos: sem
   * cartão não há dia, com cartão os dois dias existem.
   *
   * Guarda o DIA (1-31), nunca uma data de ciclo: a data de cada
   * fechamento é derivada com clamp ao último dia do mês (dia 31 fecha em
   * 30/11 e 28/02), na mesma regra que `addMonths` já usa nas parcelas.
   *
   * MUDAR ESTE DIA NÃO REESCREVE NENHUMA FATURA. A regra de fechamento
   * roda UMA VEZ, no nascimento do lançamento, e o resultado fica
   * congelado em `transactions.competenceDate` — a fatura é agrupada por
   * esse valor gravado, não recalculada daqui. É o mesmo mecanismo do
   * `categoryNameSnapshot`: congela-se o derivado onde o input pode mudar
   * depois. Sem isso, trocar o dia de fechamento reescreveria em silêncio
   * faturas que o dono já viu e pagou — que é justamente o argumento que
   * obrigaria a materializar a fatura numa tabela. Congelando, ele cai.
   *
   * A consequência tem que ser DITA a quem muda, não deduzida: o PATCH
   * responde com `closingRuleChangeWarning` explicando que o passado não
   * se move e que a regra nova vale das próximas compras em diante.
   */
  @Column({ type: 'int', nullable: true })
  closingDay: number | null;

  /**
   * Dia do VENCIMENTO da fatura, e o que define QUAL MÊS a fatura é: a
   * fatura é identificada pelo mês em que vence, não pelo mês em que
   * fecha. Ver o docblock de `invoice.util.ts` — a convenção viaja no
   * payload da fatura, porque a tela não pode inferi-la.
   */
  @Column({ type: 'int', nullable: true })
  dueDay: number | null;

  /**
   * Limite do cartão, OPCIONAL e permanentemente opcional.
   *
   * `null` não é pendência nem estado a migrar: é "não cadastrado", e o
   * cartão funciona inteiro sem ele — o que falta é só a barra de uso. Por
   * isso não há backfill e não há aviso pedindo que se preencha.
   *
   * ⚠️ **É INFORMAÇÃO, NUNCA VALIDAÇÃO.** Nada neste sistema recusa uma
   * compra por causa dele, e essa é a razão de o limite ter ficado fora do
   * Bloco 4a: compra no cartão é fato consumado, e regra que bloqueia fato
   * consumado faz o app discordar da realidade e o dono parar de lançar. O
   * uso pode passar de 100% e isso é um estado NORMAL — ver
   * `CardLimitUsage`.
   *
   * O CHECK exige `> 0` quando presente: limite zero não é "sem limite", é
   * "não cabe nada", e as duas coisas precisam continuar distinguíveis.
   * Fora de cartão é sempre nulo, na mesma simetria de `closingDay` e
   * `dueDay` — cheque especial de conta corrente é outro conceito, e já
   * vive no `initialBalance` negativo.
   */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
    transformer: new DecimalTransformer(),
  })
  creditLimit: Decimal | null;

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
