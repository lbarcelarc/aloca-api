import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';
import { Transform } from 'class-transformer';

/**
 * Fusos que o runtime reconhece (lista IANA canônica do ICU). Set para a
 * validação não varrer ~400 strings a cada requisição.
 */
const SUPPORTED_TIMEZONES = new Set(Intl.supportedValuesOf('timeZone'));

function IsSupportedTimezone(options?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isSupportedTimezone',
      target: object.constructor,
      propertyName: String(propertyName),
      options,
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && SUPPORTED_TIMEZONES.has(value),
        defaultMessage: () =>
          'timezone deve ser um fuso IANA válido, ex: "America/Sao_Paulo"',
      },
    });
  };
}

/**
 * Edição de perfil. Todo campo é opcional — um PATCH pode mudar só o nome.
 *
 * `baseCurrency` está FORA de propósito, e não é só porque o front formata
 * em BRL fixo. Ela não é campo de formatação: é a moeda em que o ledger
 * inteiro já está denominado. Não existe tabela de câmbio, nem cotação
 * histórica, nem conversão em lugar nenhum do código — trocá-la não
 * converteria nada, só faria os mesmos números passarem a significar outra
 * coisa, retroativamente e em silêncio, inclusive na apuração de IR, que é
 * regra brasileira em reais. Multimoeda de verdade é trabalho de câmbio,
 * não um campo editável aqui.
 */
export class UpdateProfileDto {
  @ApiPropertyOptional({
    example: 'Arthur Godoy Bezerra',
    minLength: 2,
    maxLength: 120,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({
    example: 'America/Sao_Paulo',
    description:
      'Fuso IANA. Validado contra a lista que o runtime reconhece — ' +
      'string arbitrária é recusada com 400.',
  })
  @IsOptional()
  @IsSupportedTimezone()
  timezone?: string;
}
