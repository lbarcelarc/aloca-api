import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { TaxAssetClass } from '../entities/tax-monthly-assessment.entity';

export class FindAssessmentsQueryDto {
  @ApiPropertyOptional({ enum: TaxAssetClass, example: TaxAssetClass.ACOES })
  @IsOptional()
  @IsEnum(TaxAssetClass)
  assetClass?: TaxAssetClass;
}
