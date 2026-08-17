import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { TransactionType } from '../entities/category.entity';

export class CreateCategoryDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsEnum(TransactionType)
  type: TransactionType;

  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, {
    message: 'color deve ser um hex válido (#RRGGBB)',
  })
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;
}
