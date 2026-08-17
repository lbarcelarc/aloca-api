import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

/** Ticker e classe são imutáveis após a criação — identificam o ativo nas operations. */
export class UpdateAssetDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;
}
