import { IsEnum, IsOptional } from 'class-validator';
import { TaxAssetClass } from '../entities/tax-monthly-assessment.entity';

export class FindAssessmentsQueryDto {
  @IsOptional()
  @IsEnum(TaxAssetClass)
  assetClass?: TaxAssetClass;
}
