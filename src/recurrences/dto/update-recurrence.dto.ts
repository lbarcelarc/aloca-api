import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Type } from 'class-transformer';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * Campo declarado só para ser RECUSADO com a razão escrita — mesma
 * escolha do `UpdateOperationDto`. O `forbidNonWhitelisted` global já
 * barraria, mas com "property accountId should not exist", que diz que
 * não passa e não diz o que fazer.
 */
@ValidatorConstraint({ name: 'imutavelNaRegra', async: false })
class ImutavelNaRegra implements ValidatorConstraintInterface {
  validate(): boolean {
    return false;
  }

  defaultMessage(args: ValidationArguments): string {
    return args.constraints[0] as string;
  }
}

const REASON_ACCOUNT =
  'Trocar a conta de uma regra não é edição: as ocorrências que já ' +
  'nasceram continuariam na conta antiga e as próximas nasceriam na ' +
  'nova, e o saldo das duas passaria a contar metade de um compromisso ' +
  'só. Encerre esta regra e crie outra na conta certa.';

const REASON_SHAPE =
  'O passo e o início definem QUANDO cada ocorrência cai, e as que já ' +
  'nasceram não se movem: mudá-los deixaria a série com dois ritmos, sem ' +
  'nada na tela dizendo onde um vira o outro. Encerre esta regra e crie ' +
  'outra com o ritmo novo — o histórico fica.';

const REASON_TYPE =
  'Trocar receita por despesa inverteria o sinal das próximas ' +
  'ocorrências mantendo as antigas como estão. Encerre e crie de novo.';

/**
 * Edição da REGRA. Escopo estreito, como o do `PATCH /operations/:id`.
 *
 * ⚠️ ESTA ROTA MEXE NAS DUAS METADES: a regra e as ocorrências FUTURAS
 * ainda pendentes, na MESMA transação de banco. Mexer só na regra
 * deixaria a tela mostrando o valor antigo por doze meses; mexer só nas
 * linhas faria o valor antigo VOLTAR quando o horizonte avançasse — e
 * esse é o defeito que aparece meses depois, com a causa fora de vista.
 *
 * `null` é significativo em `endDate`, `maxOccurrences` e `notes`: é
 * LIMPAR. Em `endDate`/`maxOccurrences`, limpar é transformar a regra em
 * SEM FIM. Ausente é "não mexe".
 */
export class UpdateRecurrenceDto {
  @ApiPropertyOptional({ example: '1600.00' })
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount?: string;

  @ApiPropertyOptional({ example: 'Aluguel (reajustado)', maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @ApiPropertyOptional({ example: 42 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  categoryId?: number;

  @ApiPropertyOptional({
    example: '2027-12-01',
    nullable: true,
    description: 'null LIMPA o fim por data, tornando a regra sem fim.',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string | null;

  @ApiPropertyOptional({ example: 12, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  @Type(() => Number)
  maxOccurrences?: number | null;

  @ApiPropertyOptional({ example: 'Reajuste do contrato', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ description: REASON_ACCOUNT })
  @IsOptional()
  @Validate(ImutavelNaRegra, [REASON_ACCOUNT])
  accountId?: never;

  @ApiPropertyOptional({ description: REASON_SHAPE })
  @IsOptional()
  @Validate(ImutavelNaRegra, [REASON_SHAPE])
  startDate?: never;

  @ApiPropertyOptional({ description: REASON_SHAPE })
  @IsOptional()
  @Validate(ImutavelNaRegra, [REASON_SHAPE])
  intervalMonths?: never;

  @ApiPropertyOptional({ description: REASON_TYPE })
  @IsOptional()
  @Validate(ImutavelNaRegra, [REASON_TYPE])
  type?: never;
}
