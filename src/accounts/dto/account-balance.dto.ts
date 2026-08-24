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
export class AccountWithBalance {
  @ApiProperty({ example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b' })
  id: string;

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
