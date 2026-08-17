import { IsEnum, IsString, Length, MaxLength } from 'class-validator';
import { AssetClass } from '../entities/asset.entity';

export class CreateAssetDto {
  @IsString()
  @MaxLength(20)
  ticker: string;

  @IsString()
  @MaxLength(120)
  name: string;

  @IsEnum(AssetClass)
  class: AssetClass;

  @IsString()
  @Length(3, 3)
  currency: string;
}
