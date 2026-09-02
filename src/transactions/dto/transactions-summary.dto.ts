import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import Decimal from 'decimal.js';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';

export class TransactionsSummaryQueryDto {
  @ApiPropertyOptional({
    example: '2026-08-01',
    description:
      'Mês de competência (qualquer dia do mês desejado). Sem ele, o ' +
      'resumo cobre todas as transações do usuário.',
  })
  @IsOptional()
  @IsDateString()
  month?: string;

  @ApiPropertyOptional({
    example: 42,
    description:
      'Restringe o resumo a uma conta de caixa. Sem ele, cobre todas.',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  accountId?: number;

  @ApiPropertyOptional({
    example: 7,
    description:
      'Restringe o resumo a uma categoria. Sem ele, cobre todas. ' +
      'Filtrando por categoria, `transfers` é sempre zero: transferência ' +
      'não tem categoria (o banco a proíbe), então nenhuma sobrevive ao ' +
      'recorte.',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  categoryId?: number;
}

export class TransactionsSummaryCounts {
  @ApiProperty({ example: 2 })
  pending: number;

  @ApiProperty({ example: 5 })
  paid: number;

  @ApiProperty({ example: 0 })
  canceled: number;
}

/**
 * Totais de um tipo (receita ou despesa), quebrados por status.
 *
 * CLASSE, e não objeto literal: o DecimalSerializerInterceptor só encontra
 * a escala declarada em `@ResponseScale` se o objeto devolvido for
 * INSTÂNCIA da classe decorada — espalhar num literal perde a declaração
 * e cairia no default (ver o docblock do decorator).
 */
export class TransactionsSummaryTotals {
  @ApiProperty({ example: '1200.00' })
  @ResponseScale(MONEY_SCALE)
  pending: Decimal;

  @ApiProperty({ example: '3500.00' })
  @ResponseScale(MONEY_SCALE)
  paid: Decimal;

  @ApiProperty({
    example: '150.00',
    description:
      'Informativo. NÃO entra em `total` — transação cancelada não é dinheiro.',
  })
  @ResponseScale(MONEY_SCALE)
  canceled: Decimal;

  @ApiProperty({
    example: '4700.00',
    description: 'pending + paid. CANCELED fica de fora, de propósito.',
  })
  @ResponseScale(MONEY_SCALE)
  total: Decimal;

  @ApiProperty({ type: TransactionsSummaryCounts })
  count: TransactionsSummaryCounts;
}

export class TransactionsSummaryBalance {
  @ApiProperty({
    example: '400.00',
    description: 'receitas - despesas pendentes.',
  })
  @ResponseScale(MONEY_SCALE)
  pending: Decimal;

  @ApiProperty({
    example: '1400.00',
    description: 'receitas - despesas já pagas (caixa realizado do mês).',
  })
  @ResponseScale(MONEY_SCALE)
  paid: Decimal;

  @ApiProperty({
    example: '1800.00',
    description: 'receitas - despesas somando pendente e pago.',
  })
  @ResponseScale(MONEY_SCALE)
  total: Decimal;
}

/**
 * Uma fatia do gasto do mês. Uma por categoria viva que teve despesa, mais
 * uma por NOME CONGELADO de categoria órfã (ver `orphaned`).
 */
export class TransactionsSummaryCategorySlice {
  @ApiProperty({
    example: 'cat:7',
    description:
      'Chave estável para a tela usar como identidade da fatia. NÃO usar ' +
      '`categoryId` para isso: ele é null em toda fatia órfã, e pode ' +
      'haver mais de uma.',
  })
  key: string;

  @ApiProperty({
    example: 7,
    nullable: true,
    description:
      'null quando a categoria não existe mais e o nome veio do snapshot ' +
      'congelado no lançamento.',
  })
  categoryId: number | null;

  @ApiProperty({ example: 'Mercado' })
  name: string;

  @ApiProperty({ example: '#E5533D', nullable: true })
  color: string | null;

  @ApiProperty({ example: 'cart', nullable: true })
  icon: string | null;

  @ApiProperty({
    example: false,
    description:
      'Categoria arquivada. ENTRA no gasto do mês de qualquer jeito: ' +
      'arquivar impede lançamento novo, não congela nem apaga o passado. ' +
      'Omiti-la faria a barra deixar de somar o total.',
  })
  archived: boolean;

  @ApiProperty({
    example: false,
    description:
      'A categoria não existe mais e `name` é o snapshot congelado no ' +
      'momento do lançamento. Hoje é sempre false — a exclusão de ' +
      'categoria com lançamento é recusada —, mas o esquema permite o ' +
      'estado, e ele é a razão de o snapshot existir.',
  })
  orphaned: boolean;

  @ApiProperty({ type: TransactionsSummaryTotals })
  totals: TransactionsSummaryTotals;
}

/**
 * Decomposição do gasto do mês por categoria, com a conferência de que as
 * partes fecham com o total.
 *
 * A conferência não é decoração: `sum` sai de um GROUP BY por categoria e
 * `expenseTotal` sai do GROUP BY por tipo/status, que são DUAS agregações
 * independentes sobre as mesmas linhas. Divergência aqui é defeito nosso,
 * e o payload prefere declará-la a deixar a tela desenhar uma barra que
 * não soma o total.
 */
export class TransactionsSummaryByCategory {
  @ApiProperty({
    type: [TransactionsSummaryCategorySlice],
    description:
      'Ordenadas por `totals.total` decrescente, desempate por nome. ' +
      'NUNCA truncada: cortar num top-N faria as partes deixarem de ' +
      'somar o total, que é exatamente o que este bloco existe para ' +
      'garantir.',
  })
  categories: TransactionsSummaryCategorySlice[];

  @ApiProperty({
    example: '2900.00',
    description: 'Soma de `categories[].totals.total`.',
  })
  @ResponseScale(MONEY_SCALE)
  sum: Decimal;

  @ApiProperty({
    example: '2900.00',
    description:
      'O mesmo valor de `expense.total`, repetido aqui para a conferência.',
  })
  @ResponseScale(MONEY_SCALE)
  expenseTotal: Decimal;

  @ApiProperty({
    example: '0.00',
    description: 'expenseTotal - sum. Zero quando as partes fecham.',
  })
  @ResponseScale(MONEY_SCALE)
  difference: Decimal;

  @ApiProperty({
    example: true,
    description:
      '`difference` é zero. Falso significa defeito de servidor: a tela ' +
      'não deve desenhar a barra empilhada como se ela representasse o ' +
      'total.',
  })
  closes: boolean;

  @ApiProperty({
    example: 'Para onde foi o gasto do mês, por categoria.',
  })
  answers: string;

  @ApiProperty({
    description:
      'O que esta decomposição NÃO responde, para a tela não prometer ' +
      'demais. Viaja no payload de propósito, no padrão do snapshot de ' +
      'patrimônio: quem desenha o gráfico tem em mãos a ressalva.',
  })
  doesNotAnswer: string;
}

export class TransactionsSummary {
  @ApiProperty({
    example: '2026-08-01',
    nullable: true,
    description:
      'Primeiro dia do mês consultado, ou null quando o resumo cobre tudo.',
  })
  referenceMonth: string | null;

  @ApiProperty({ type: TransactionsSummaryTotals })
  income: TransactionsSummaryTotals;

  @ApiProperty({ type: TransactionsSummaryTotals })
  expense: TransactionsSummaryTotals;

  @ApiProperty({ type: TransactionsSummaryBalance })
  balance: TransactionsSummaryBalance;

  @ApiProperty({
    type: TransactionsSummaryTotals,
    description:
      'Transferências entre contas do próprio usuário, cada uma contada ' +
      'UMA vez. INFORMATIVO: não entra em income, expense nem balance — é ' +
      'o mesmo dinheiro mudando de conta, não dinheiro que entrou ou saiu ' +
      'do patrimônio. Com accountId, cobre os dois lados: a que saiu da ' +
      'conta e a que entrou nela.',
  })
  transfers: TransactionsSummaryTotals;

  @ApiProperty({
    type: TransactionsSummaryTotals,
    description:
      'A parte de `transfers` que ENTROU. Com accountId, são as que têm a ' +
      'conta como destino (inclui o crédito de venda de ativo, cuja ' +
      'origem é o investimento e não uma conta). Sem accountId, são todas ' +
      'as que têm alguma conta de destino.',
  })
  transfersIn: TransactionsSummaryTotals;

  @ApiProperty({
    type: TransactionsSummaryTotals,
    description:
      'A parte de `transfers` que SAIU. Com accountId, são as que têm a ' +
      'conta como origem (inclui o débito de compra de ativo). ' +
      'FILTRANDO POR CONTA, transfersIn + transfersOut = transfers, ' +
      'porque uma transferência não pode ter a mesma conta nos dois ' +
      'lados. SEM filtro de conta, a soma das duas é MAIOR que ' +
      '`transfers`: uma transferência entre duas contas aparece nas duas ' +
      'pontas, e é isso que se quer ver num resumo geral.',
  })
  transfersOut: TransactionsSummaryTotals;

  @ApiProperty({
    type: TransactionsSummaryByCategory,
    description:
      'Decomposição de `expense` por categoria, sempre presente e sempre ' +
      'fechando com `expense.total` sob os MESMOS filtros. Só DESPESA: ' +
      'receita não é decomposta aqui.',
  })
  byCategory: TransactionsSummaryByCategory;
}
