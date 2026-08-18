import { ApiProperty } from '@nestjs/swagger';
import { IsDateString } from 'class-validator';

export class RedeemApplicationDto {
  @ApiProperty({ example: '2026-03-10' })
  @IsDateString()
  redemptionDate: string;
}
