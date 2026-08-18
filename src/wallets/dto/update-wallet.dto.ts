import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

/** Só o nome muda — isDefault é definido no cadastro e não é editável. */
export class UpdateWalletDto {
  @ApiProperty({ example: 'Reserva (12 meses)' })
  @IsString()
  @Length(1, 80)
  name: string;
}
