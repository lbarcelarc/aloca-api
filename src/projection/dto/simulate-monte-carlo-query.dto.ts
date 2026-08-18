import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const SIGNED_PERCENT_REGEX = /^-?\d{1,3}(\.\d{1,4})?$/;
const NONNEGATIVE_PERCENT_REGEX = /^\d{1,3}(\.\d{1,4})?$/;

export class SimulateMonteCarloQueryDto {
  @ApiProperty({ example: '500.00', description: 'Aporte mensal constante.' })
  @Matches(MONEY_REGEX, {
    message:
      'monthlyContribution deve ser um valor monetário válido, ex: "500.00"',
  })
  monthlyContribution: string;

  @ApiProperty({
    example: '8.00',
    description:
      'Retorno anual esperado (%) — input manual, sem histórico suficiente pra estimar automaticamente nesta fase.',
  })
  @Matches(SIGNED_PERCENT_REGEX, {
    message: 'expectedReturnRate deve ser um percentual válido, ex: "8.00"',
  })
  expectedReturnRate: string;

  @ApiProperty({
    example: '15.00',
    description: 'Volatilidade anual (%) — também input manual nesta fase.',
  })
  @Matches(NONNEGATIVE_PERCENT_REGEX, {
    message: 'volatility deve ser um percentual não-negativo, ex: "15.00"',
  })
  volatility: string;

  @ApiProperty({ example: 120, minimum: 1, maximum: 360 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(360)
  months: number;

  @ApiPropertyOptional({
    example: 1000,
    default: 1000,
    minimum: 100,
    maximum: 5000,
    description:
      'Número de trajetórias simuladas. Limitado a 5000 para não travar o servidor no free tier.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(5000)
  scenarios?: number;
}
