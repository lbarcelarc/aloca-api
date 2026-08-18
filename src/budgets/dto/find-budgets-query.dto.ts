import { ApiProperty } from '@nestjs/swagger';
import { IsDateString } from 'class-validator';

export class FindBudgetsQueryDto {
  @ApiProperty({ example: '2026-08-01' })
  @IsDateString()
  month: string;
}
