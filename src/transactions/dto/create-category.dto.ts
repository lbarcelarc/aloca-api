import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { TransactionType } from '../entities/category.entity';

export class CreateCategoryDto {
  @ApiProperty({ example: 'Mercado', maxLength: 80 })
  @IsString()
  @MaxLength(80)
  name: string;

  @ApiProperty({ enum: TransactionType, example: TransactionType.EXPENSE })
  @IsEnum(TransactionType)
  type: TransactionType;

  @ApiPropertyOptional({ example: '#FF5733', pattern: '^#[0-9A-Fa-f]{6}$' })
  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, {
    message: 'color deve ser um hex válido (#RRGGBB)',
  })
  color?: string;

  @ApiPropertyOptional({ example: 'shopping-cart', maxLength: 40 })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;
}
