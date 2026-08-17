import { IsString, MaxLength } from 'class-validator';

export class CreateCustodianDto {
  @IsString()
  @MaxLength(80)
  name: string;
}
