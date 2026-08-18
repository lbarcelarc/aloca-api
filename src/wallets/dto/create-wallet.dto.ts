import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class CreateWalletDto {
  @ApiProperty({ example: 'Reserva de emergência' })
  @IsString()
  @Length(1, 80)
  name: string;
}
