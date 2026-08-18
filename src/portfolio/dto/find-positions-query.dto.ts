import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBooleanString, IsOptional } from 'class-validator';

export class FindPositionsQueryDto {
  @ApiPropertyOptional({
    example: 'true',
    description:
      'Quando "true", inclui posições zeradas (ativo totalmente vendido).',
  })
  @IsOptional()
  @IsBooleanString()
  includeZero?: string;
}
