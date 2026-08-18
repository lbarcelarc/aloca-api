import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export class CreateCustodianDto {
  @ApiProperty({ example: 'XP Investimentos', maxLength: 80 })
  @IsString()
  @MaxLength(80)
  name: string;
}
