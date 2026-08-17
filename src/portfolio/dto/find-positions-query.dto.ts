import { IsBooleanString, IsOptional } from 'class-validator';

export class FindPositionsQueryDto {
  /** Quando "true", inclui posições zeradas (ativo totalmente vendido). */
  @IsOptional()
  @IsBooleanString()
  includeZero?: string;
}
