import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsString, Length, MaxLength } from 'class-validator';
import { AssetClass } from '../entities/asset.entity';

export class CreateAssetDto {
  @ApiProperty({ example: 'PETR4', maxLength: 20 })
  @IsString()
  @MaxLength(20)
  ticker: string;

  @ApiProperty({ example: 'Petrobras PN', maxLength: 120 })
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty({ enum: AssetClass, example: AssetClass.ACAO })
  @IsEnum(AssetClass)
  class: AssetClass;

  @ApiProperty({ example: 'BRL', minLength: 3, maxLength: 3 })
  @IsString()
  @Length(3, 3)
  currency: string;
}
