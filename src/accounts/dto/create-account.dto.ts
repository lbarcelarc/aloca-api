import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsString, Matches, MaxLength } from 'class-validator';
import { AccountType } from '../entities/account.entity';

/**
 * Aceita sinal negativo, ao contrário do MONEY_REGEX das transações: o
 * valor de um lançamento é sempre positivo (o sinal vem do `type`), mas
 * saldo de conta corrente pode estar no vermelho.
 */
export const SIGNED_MONEY_REGEX = /^-?\d{1,16}(\.\d{1,2})?$/;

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
}
