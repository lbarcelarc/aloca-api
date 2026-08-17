import { IsDateString } from 'class-validator';

export class FindBudgetsQueryDto {
  @IsDateString()
  month: string;
}
