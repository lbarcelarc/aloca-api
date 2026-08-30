import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { TransactionType } from '../entities/category.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export class CreateTransactionDto {
  @ApiProperty({ enum: TransactionType, example: TransactionType.EXPENSE })
  @IsEnum(TransactionType)
  type: TransactionType;

  @ApiProperty({ example: 'Compra do mês', maxLength: 160 })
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
      'Conta de caixa de onde o dinheiro sai (ou para onde entra). ' +
      'Obrigatório — é o que permite derivar o saldo. Num parcelamento, ' +
      'todas as parcelas nascem na mesma conta.',
  })
  @IsInt()
  @Type(() => Number)
  accountId: number;

  @ApiProperty({
    example: '1234.56',
    description:
      'Valor total do lançamento (ou do plano de parcelamento, se installmentTotal > 1).',
  })
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount: string;

  @ApiProperty({
    example: '2026-08-01',
    description:
      'Mês de competência da primeira parcela — normalizado para o dia 1.',
  })
  @IsDateString()
  competenceDate: string;

  @ApiProperty({
    example: '2026-08-10',
    description: 'Data de vencimento da primeira parcela.',
  })
  @IsDateString()
  dueDate: string;

  @ApiPropertyOptional({ example: 3, minimum: 1, maximum: 360, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(360)
  installmentTotal?: number;

  /**
   * NASCER PAGO, EM UMA CHAMADA.
   *
   * Registrar o que JÁ aconteceu é o caso mais comum de um app de finanças
   * pessoais, e custava duas idas: criar e depois `PATCH /:id/pay`. Entre
   * as duas há uma janela real — se a segunda falha, sobra um lançamento
   * pendente que ninguém pediu.
   *
   * Não é caminho novo: `POST /transactions/card-purchase` já nasce PAID
   * com `paidAt` desde que existe. O que faltava era expor isso aqui.
   *
   * COM `installmentTotal > 1` A COMBINAÇÃO É RECUSADA, e a recusa é a
   * resposta certa. "Já paguei" sobre doze parcelas tem duas leituras
   * possíveis — marcar as doze quitaria um ano de dívida futura de uma
   * vez; marcar só a primeira é regra que ninguém pediu — e escolher uma
   * delas em silêncio deixaria metade dos clientes com o oposto do que
   * quis. O `aloca-web` já esconde a caixa quando o parcelamento está
   * ligado, pelo mesmo motivo.
   */
  @ApiPropertyOptional({
    example: '2026-08-10T14:30:00.000Z',
    description:
      'Quando o dinheiro efetivamente andou. Informado, o lançamento NASCE ' +
      'PAGO e já entra no saldo; ausente, nasce PENDENTE e o saldo só se ' +
      'move quando ele for marcado como pago.',
  })
  @IsOptional()
  @IsDateString()
  paidAt?: string;

  @ApiPropertyOptional({
    example: 'Compra parcelada no cartão Nubank',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
