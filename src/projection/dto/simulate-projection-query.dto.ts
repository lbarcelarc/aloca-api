import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Matches, Max, Min } from 'class-validator';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const SIGNED_PERCENT_REGEX = /^-?\d{1,3}(\.\d{1,4})?$/;

export class SimulateProjectionQueryDto {
  @ApiProperty({ example: '500.00', description: 'Aporte mensal constante.' })
  @Matches(MONEY_REGEX, {
    message:
      'monthlyContribution deve ser um valor monetário válido, ex: "500.00"',
  })
  monthlyContribution: string;

  @ApiProperty({
    example: '8.00',
    description:
      'Taxa de retorno anual esperada (%), informada manualmente pelo usuário.',
  })
  @Matches(SIGNED_PERCENT_REGEX, {
    message: 'annualReturnRate deve ser um percentual válido, ex: "8.00"',
  })
  annualReturnRate: string;

  @ApiProperty({
    example: 120,
    minimum: 1,
    maximum: 600,
    description: 'Meses a projetar (máx. 50 anos).',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(600)
  months: number;
}
