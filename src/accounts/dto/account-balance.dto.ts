import { ApiProperty } from '@nestjs/swagger';
import Decimal from 'decimal.js';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';
import { AccountType } from '../entities/account.entity';

/**
 * O que ficou de FORA do saldo por ser anterior ao saldo inicial.
 *
 * Existe para que a diferença nunca seja silenciosa. Com o banco limpo
 * (Bloco 3) isto é sempre zero: a conta nasce com a data de hoje e não há
 * passado. Passa a valer se um dia entrar extrato retroativo — e o certo
 * ali é lançar um ajuste explícito, não mexer no `initialDate` da conta
 * (ver o docblock de `Account.initialDate`).
 */
export class AccountDisregardedBefore {
  @ApiProperty({
    example: 0,
    description: 'Quantos lançamentos pagos são anteriores ao saldo inicial.',
  })
  count: number;

  @ApiProperty({
    example: '0.00',
    description:
      'Receitas menos despesas desses lançamentos. Diferente de zero ' +
      'significa que a lista mostra dinheiro que o saldo não contou.',
  })
  @ResponseScale(MONEY_SCALE)
  net: Decimal;
}

/**
 * Conta + saldo derivado. CLASSE, e não objeto literal, porque o
 * DecimalSerializerInterceptor só acha a escala de `@ResponseScale` em
 * INSTÂNCIA da classe decorada (ver o docblock do decorator).
 *
 * O saldo vem quebrado nas parcelas que o formam — inicial, entradas,
 * saídas — em vez de só no total: quando um número parecer errado, a
 * própria resposta diz de onde ele veio, sem precisar refazer a conta a
 * partir da lista de lançamentos.
 */
/**
 * O USO DO LIMITE DO CARTÃO.
 *
 * ⚠️ **`committed` NÃO é `creditCardDebt`, e a diferença foi medida.** O
 * consolidado aplica o corte `paidAt >= initialDate`, que existe por uma
 * razão legítima em conta de caixa — o `initialBalance` é o extrato de uma
 * data, e o que veio antes já está embutido nele. **Em cartão essa razão não
 * vale**: o que foi comprado antes do cadastro continua devendo e não está
 * embutido em lugar nenhum. Medido em 02/09/2026 contra Postgres real: um
 * cartão cadastrado hoje, com três compras anteriores, aparecia com
 * `creditCardDebt` de R$ 0,00 e R$ 1.800 em três faturas abertas. Uma barra
 * sobre aquele número diria 0% de limite usado.
 *
 * `committed` replica a soma das faturas, com as MESMAS regras de status que
 * `CardInvoiceService.getInvoice` usa — e a assimetria entre elas é
 * deliberada lá, então é copiada aqui em vez de "corrigida":
 *
 *     committed = -initialBalance
 *               + Σ compras   (EXPENSE no cartão, qualquer status menos CANCELED)
 *               - Σ estornos  (INCOME  no cartão, qualquer status menos CANCELED)
 *               - Σ pagamentos (TRANSFER para o cartão, só PAID)
 *
 * Compra conta PENDING; pagamento não. Pagamento agendado que ainda não saiu
 * da conta não libera limite nenhum.
 *
 * **COM SINAL, e isso não é detalhe.** Um estorno maior que as compras do mês
 * deixa aquela fatura em `remaining` negativo — crédito a favor, que LIBERA
 * limite de verdade. Medido: um estorno de R$ 900 numa fatura de R$ 100 dá
 * -800 naquele mês; somando só os positivos o cartão daria 1.600 e com sinal
 * dá 800. Ignorar o crédito mostraria a barra mais cheia do que está.
 *
 * **`-initialBalance` está aí porque a dívida inicial do cartão não vive em
 * fatura nenhuma.** As faturas são derivadas só de transações, e o campo
 * "dívida inicial" do cadastro não é uma delas. Sem este termo, quem
 * declarasse dever R$ 2.000 ao cadastrar o cartão veria 0% de uso. Quando ele
 * é zero — o caso normal — `committed` é exatamente a soma dos `remaining`.
 */
export class CardLimitUsage {
  @ApiProperty({ example: '5000.00' })
  @ResponseScale(MONEY_SCALE)
  creditLimit: Decimal;

  @ApiProperty({
    example: '2500.00',
    description:
      'Quanto do limite está comprometido. É um PISO — ver doesNotAnswer.',
  })
  @ResponseScale(MONEY_SCALE)
  committed: Decimal;

  @ApiProperty({
    example: '2500.00',
    description:
      'creditLimit - committed. NEGATIVO quando o uso passou do limite, e ' +
      'esse é um estado normal (ver overLimit). A tela não precisa subtrair ' +
      'dinheiro para tê-lo.',
  })
  @ResponseScale(MONEY_SCALE)
  available: Decimal;

  @ApiProperty({
    example: 50,
    description:
      'Largura da barra, 0 a 100, TRAVADA em 100. É geometria de tela, não ' +
      'dinheiro — o único `number` que este payload carrega. Travada porque ' +
      'uma barra de 130% desenha para fora do card e afirma precisão sobre ' +
      'um número que o app não tem; o excedente continua legível em ' +
      '`available` e em `usedPercentRaw`.',
  })
  usedPercent: number;

  @ApiProperty({
    example: 130,
    description:
      'A porcentagem SEM a trava, para o texto poder dizer o tamanho do ' +
      'estouro. Igual a usedPercent enquanto o uso não passa do limite.',
  })
  usedPercentRaw: number;

  @ApiProperty({
    example: false,
    description:
      'O uso passou do limite cadastrado. ESTADO NORMAL, não erro: pode ser ' +
      'rotativo, pode ser limite que o emissor subiu, pode ser cadastro ' +
      'velho — e o app não distingue os três. Ver doesNotAnswer.',
  })
  overLimit: boolean;

  @ApiProperty({
    example: 'Quanto do limite deste cartão já está comprometido.',
  })
  answers: string;

  @ApiProperty({
    description:
      'As ressalvas, renderizadas como vieram. Viajam no payload pela mesma ' +
      'regra do `answers` da série de patrimônio: quem desenha a barra tem ' +
      'em mãos o que ela não promete.',
  })
  doesNotAnswer: string;
}

export class AccountWithBalance {
  @ApiProperty({ example: 42 })
  id: number;

  @ApiProperty({ example: 'Nubank' })
  name: string;

  @ApiProperty({ enum: AccountType, example: AccountType.CHECKING })
  type: AccountType;

  @ApiProperty({
    example: null,
    nullable: true,
    description: 'Dia do fechamento. Não nulo apenas em CREDIT_CARD.',
  })
  closingDay: number | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Dia do vencimento, que é o que dá nome à fatura. Não nulo apenas ' +
      'em CREDIT_CARD.',
  })
  dueDay: number | null;

  @ApiProperty({ example: '2540.75' })
  @ResponseScale(MONEY_SCALE)
  initialBalance: Decimal;

  @ApiProperty({ example: '2026-08-20' })
  initialDate: string;

  @ApiProperty({
    example: '4800.00',
    description: 'Receitas PAGAS de initialDate em diante.',
  })
  @ResponseScale(MONEY_SCALE)
  paidIncome: Decimal;

  @ApiProperty({
    example: '3120.40',
    description: 'Despesas PAGAS de initialDate em diante.',
  })
  @ResponseScale(MONEY_SCALE)
  paidExpense: Decimal;

  @ApiProperty({
    example: '500.00',
    description: 'Transferências RECEBIDAS e pagas, de initialDate em diante.',
  })
  @ResponseScale(MONEY_SCALE)
  transfersIn: Decimal;

  @ApiProperty({
    example: '200.00',
    description: 'Transferências ENVIADAS e pagas, de initialDate em diante.',
  })
  @ResponseScale(MONEY_SCALE)
  transfersOut: Decimal;

  @ApiProperty({
    example: '4520.35',
    description:
      'initialBalance + paidIncome + transfersIn - paidExpense - ' +
      'transfersOut. PENDING não entra (dinheiro que ainda não se moveu) ' +
      'e CANCELED nunca entra.',
  })
  @ResponseScale(MONEY_SCALE)
  currentBalance: Decimal;

  @ApiProperty({ type: AccountDisregardedBefore })
  disregardedBeforeInitialDate: AccountDisregardedBefore;

  @ApiProperty({
    example: null,
    nullable: true,
    description: 'Instante do arquivamento, ou null se a conta está ativa.',
  })
  archivedAt: Date | null;

  @ApiProperty({
    example: '5000.00',
    nullable: true,
    description:
      'Limite cadastrado do cartão, ou null. Null em toda conta de caixa e ' +
      'no cartão sem limite informado — que é estado permanente e legítimo.',
  })
  @ResponseScale(MONEY_SCALE)
  creditLimit: Decimal | null;

  @ApiProperty({
    type: () => CardLimitUsage,
    nullable: true,
    description:
      'O uso do limite. NULL quando não é cartão ou quando não há limite ' +
      'cadastrado — e a tela não pode traduzir esse null em zero nem em ' +
      'barra vazia: zero leria "limite esgotado" e barra vazia leria ' +
      '"limite folgado", duas mentiras em direções opostas.',
  })
  limit: CardLimitUsage | null;
}

/**
 * Total consolidado — o número herói da tela Início.
 *
 * Soma apenas as contas ATIVAS. Arquivada é conta que o dono declarou
 * fora de uso; deixá-la no total faria "quanto eu tenho agora" incluir
 * dinheiro que a pessoa já não considera seu caixa. O saldo dela continua
 * consultável em `GET /accounts?includeArchived=true`.
 *
 * E soma apenas as contas de CAIXA: a dívida de cartão sai em campo
 * próprio, nunca dentro do total — ver o docblock de
 * `AccountBalanceService.getSummary`.
 */
export class AccountsBalanceSummary {
  @ApiProperty({
    example: '7310.35',
    description: 'Soma do currentBalance das contas ativas.',
  })
  @ResponseScale(MONEY_SCALE)
  totalBalance: Decimal;

  @ApiProperty({
    example: 2,
    description: 'Quantas contas de CAIXA ativas entraram na soma.',
  })
  accountCount: number;

  @ApiProperty({
    example: '1170.00',
    description:
      'Dívida das faturas em aberto, somada e POSITIVA (deve-se isso). ' +
      'Fica FORA de totalBalance de propósito: "quanto eu tenho" e ' +
      '"quanto eu devo" são duas perguntas, e o total misto não responde ' +
      'nenhuma. Zero quando não há cartão.',
  })
  @ResponseScale(MONEY_SCALE)
  creditCardDebt: Decimal;

  @ApiProperty({ example: 1, description: 'Quantos cartões ativos.' })
  creditCardCount: number;

  @ApiProperty({ example: '2026-08-20T18:12:04.512Z' })
  generatedAt: string;
}
