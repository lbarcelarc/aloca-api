import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class FindAnnualReportQueryDto {
  @ApiProperty({ example: 2026, minimum: 2000 })
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  year: number;
}
