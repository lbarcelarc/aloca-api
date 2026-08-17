import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateCustodianDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;
}
