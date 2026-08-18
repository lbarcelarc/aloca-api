import { IsDateString } from 'class-validator';

export class RedeemApplicationDto {
  @IsDateString()
  redemptionDate: string;
}
