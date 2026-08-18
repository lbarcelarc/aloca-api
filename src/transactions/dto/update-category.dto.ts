import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class UpdateCategoryDto {
  @ApiPropertyOptional({ example: 'Mercado e feira', maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ example: '#33C1FF', pattern: '^#[0-9A-Fa-f]{6}$' })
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
