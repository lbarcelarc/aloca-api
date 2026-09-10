import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { RecurrenceKind } from '../entities/recurrence-rule.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export class CreateRecurrenceDto {
  @ApiProperty({ enum: RecurrenceKind, example: RecurrenceKind.EXPENSE })
  @IsEnum(RecurrenceKind)
  type: RecurrenceKind;

  @ApiProperty({ example: 'Aluguel', maxLength: 160 })
  @IsString()
  @MaxLength(160)
  description: string;

  @ApiProperty({ example: 42 })
  @IsInt()
  @Type(() => Number)
  categoryId: number;

  @ApiProperty({
    example: 42,
    description:
      'Conta de caixa ou cartão. Em cartão a competência e o vencimento ' +
      'saem da regra de fechamento, e firstDueDate é recusado.',
  })
  @IsInt()
  @Type(() => Number)
  accountId: number;

  @ApiProperty({
    example: '1500.00',
    description:
      'Valor de CADA ocorrência. A recorrência é de valor fixo: conta de ' +
      'luz se cadastra com o valor esperado, e cada ocorrência é corrigida ' +
      'antes de ser paga.',
  })
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount: string;

  @ApiProperty({
    example: 1,
    enum: [1, 12],
    description:
      'Passo entre ocorrências, em meses: 1 é mensal e 12 é anual. ' +
      'Semanal e quinzenal não existem — o passo delas não é mês nenhum, e ' +
      'a competência é mensal em todo o resto do app.',
  })
  @IsIn([1, 12])
  @Type(() => Number)
  intervalMonths: number;

  @ApiProperty({
    example: '2026-10-01',
    description:
      'Data da primeira ocorrência, e âncora de todas as outras. Em ' +
      'cartão o DIA importa: é a data da compra, que a regra de ' +
      'fechamento consome.',
  })
  @IsDateString()
  startDate: string;

  @ApiPropertyOptional({
    example: '2026-10-10',
    description:
      'Vencimento da primeira ocorrência. OBRIGATÓRIO em conta de caixa e ' +
      'RECUSADO em cartão, onde ele sai do fechamento.',
  })
  @IsOptional()
  @IsDateString()
  firstDueDate?: string;

  /**
   * As duas formas de fim, e a ausência das duas é a terceira.
   *
   * Mandar as duas juntas é 400: "até dezembro" e "12 vezes" são
   * intenções diferentes, e guardar as duas deixaria o banco com dois
   * fins capazes de discordar. O CHECK recusa de qualquer forma.
   */
  @ApiPropertyOptional({
    example: '2027-12-01',
    description: 'Fim por DATA. Não combina com maxOccurrences.',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({
    example: 12,
    description: 'Fim por CONTAGEM. Não combina com endDate.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  @Type(() => Number)
  maxOccurrences?: number;

  @ApiPropertyOptional({ example: 'Contrato até dez/2027', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
