import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class TransferApplicationWalletDto {
  @ApiProperty({
    example: '9c1f2b3a-4d5e-6789-abcd-ef0123456789',
    description: 'Carteira de destino.',
  })
  @IsUUID()
  targetWalletId: string;
}
