import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const PERCENT_REGEX = /^\d{1,3}(\.\d{1,2})?$/;

export class SimulateRebalanceDto {
  @ApiProperty({ example: '1000.00', description: 'Valor do novo aporte.' })
  @Matches(MONEY_REGEX, {
    message:
      'contributionAmount deve ser um valor monetário válido, ex: "1000.00"',
  })
  contributionAmount: string;

  @ApiPropertyOptional({
    example: '50.00',
    default: '50.00',
    description:
      'Percentual acima do alvo a partir do qual um bucket vira alerta de concentração.',
  })
  @IsOptional()
  @Matches(PERCENT_REGEX, {
    message:
      'concentrationThresholdPercentage deve ser um percentual válido, ex: "50.00"',
  })
  concentrationThresholdPercentage?: string;
}
