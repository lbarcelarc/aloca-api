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
}
