import { ApiPropertyOptional } from '@nestjs/swagger';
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
import { ISO_DATE_REGEX, SIGNED_MONEY_REGEX } from './create-account.dto';

/**
 * `name` e `type` são sempre editáveis. `initialBalance` e `initialDate`
 * só enquanto a conta não tiver nenhum lançamento — ver o docblock de
 * `AccountsService.update`.
 */
export class UpdateAccountDto {
  @ApiPropertyOptional({ example: 'Nubank (conta salário)', maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ enum: AccountType, example: AccountType.SAVINGS })
  @IsOptional()
  @IsEnum(AccountType)
  type?: AccountType;

  @ApiPropertyOptional({
    example: '2540.75',
    description:
      'Só aceito enquanto a conta não tiver lançamento. Depois disso a ' +
      'correção é um lançamento de ajuste, não uma reescrita do ponto de partida.',
  })
  @IsOptional()
  @Matches(SIGNED_MONEY_REGEX, {
    message:
      'initialBalance deve ser um valor monetário válido, ex: "123.45" ou "-80.00"',
  })
  initialBalance?: string;

  @ApiPropertyOptional({
    example: '2026-08-20',
    description: 'Mesma restrição de initialBalance.',
  })
  @IsOptional()
  @Matches(ISO_DATE_REGEX, {
    message: 'initialDate deve estar no formato YYYY-MM-DD',
  })
  initialDate?: string;

  /**
   * Editáveis a qualquer momento, INCLUSIVE com fatura já formada — e sem
   * reescrever nada do passado. A resposta traz
   * `closingRuleChangeWarning` dizendo exatamente isso, porque é aqui que
   * o usuário se engana: mudar o dia esperando corrigir faturas antigas
   * não faz nada, e o silêncio pareceria confirmação.
   */
  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 31 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  closingDay?: number;

  @ApiPropertyOptional({ example: 1, minimum: 1, maximum: 31 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number;
}
