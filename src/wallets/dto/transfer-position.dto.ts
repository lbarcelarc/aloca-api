import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/**
 * Transferência de uma posição inteira (par ativo + custodiante) para outra
 * carteira. É troca de rótulo: não gera operação, não é evento tributável e
 * não altera quantidade nem preço médio.
 */
export class TransferPositionDto {
  @ApiProperty({ example: '63ad6111-e315-4edb-8b2a-93873fa44835' })
  @IsUUID()
  assetId: string;

  @ApiProperty({ example: '5a709f78-4259-4840-8e5d-f16b70a33797' })
  @IsUUID()
  custodianId: string;

  @ApiProperty({
    example: '9c1f2b3a-4d5e-6789-abcd-ef0123456789',
    description: 'Carteira de destino.',
  })
  @IsUUID()
  targetWalletId: string;
}
