import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AccountType } from '../entities/account.entity';

/**
 * Aceita sinal negativo, ao contrário do MONEY_REGEX das transações: o
 * valor de um lançamento é sempre positivo (o sinal vem do `type`), mas
 * saldo de conta corrente pode estar no vermelho.
 */
export const SIGNED_MONEY_REGEX = /^-?\d{1,16}(\.\d{1,2})?$/;

/**
 * Limite de cartão: monetário e SEM sinal. O CHECK do banco ainda exige
 * `> 0`, e "0.00" passa por este regex de propósito — a recusa do zero é
 * regra de NEGÓCIO ("não cabe nada" é diferente de "sem limite") e sai do
 * service com a frase que explica, não de uma mensagem de formato.
 */
export const POSITIVE_MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class CreateAccountDto {
  @ApiProperty({ example: 'Nubank', maxLength: 80 })
  @IsString()
  @MaxLength(80)
  name: string;

  @ApiProperty({ enum: AccountType, example: AccountType.CHECKING })
  @IsEnum(AccountType)
  type: AccountType;

  @ApiProperty({
    example: '2540.75',
    description:
      'Saldo que a conta tinha em initialDate. Aceita negativo (cheque ' +
      'especial). É o único valor de caixa que o sistema não deriva.',
  })
  @Matches(SIGNED_MONEY_REGEX, {
    message:
      'initialBalance deve ser um valor monetário válido, ex: "123.45" ou "-80.00"',
  })
  initialBalance: string;

  @ApiProperty({
    example: '2026-08-20',
    description:
      'Data a que o saldo informado se refere — normalmente hoje, no ' +
      'momento do cadastro. Lançamentos pagos a partir dela entram no ' +
      'saldo; anteriores a ela ficam de fora e são reportados em ' +
      'disregardedBeforeInitialDate.',
  })
  @Matches(ISO_DATE_REGEX, {
    message: 'initialDate deve estar no formato YYYY-MM-DD',
  })
  initialDate: string;

  /**
   * OBRIGATÓRIOS em CREDIT_CARD e RECUSADOS nos demais tipos — validação
   * que o class-validator não consegue fazer sozinho (depende do valor de
   * outro campo), então mora no service e é garantida pelo CHECK do banco.
   * O opcional aqui é de forma, não de regra.
   */
  @ApiPropertyOptional({
    example: 25,
    minimum: 1,
    maximum: 31,
    description:
      'Dia do fechamento da fatura. Só em CREDIT_CARD, e obrigatório nele. ' +
      'Dia 29-31 é clampado ao último dia dos meses curtos.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  closingDay?: number;

  @ApiPropertyOptional({
    example: 5,
    minimum: 1,
    maximum: 31,
    description:
      'Dia do vencimento da fatura. Só em CREDIT_CARD, e obrigatório nele. ' +
      'É ele que dá NOME à fatura: a fatura é identificada pelo mês em que ' +
      'vence, não pelo mês em que fecha.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number;

  @ApiPropertyOptional({
    example: '5000.00',
    nullable: true,
    description:
      'Limite do cartão. Só em CREDIT_CARD, e OPCIONAL nele — cartão sem ' +
      'limite cadastrado funciona inteiro, só não tem a barra de uso. ' +
      'Precisa ser maior que zero: limite zero não é "sem limite", é "não ' +
      'cabe nada". É INFORMAÇÃO, nunca validação: nada recusa uma compra ' +
      'por causa dele, e passar de 100% é estado normal.',
  })
  @IsOptional()
  @Matches(POSITIVE_MONEY_REGEX, {
    message: 'creditLimit deve ser um valor monetário positivo, ex: "5000.00"',
  })
  creditLimit?: string | null;
}
