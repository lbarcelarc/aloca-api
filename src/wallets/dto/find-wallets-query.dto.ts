import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBooleanString, IsOptional } from 'class-validator';

export class FindWalletsQueryDto {
  @ApiPropertyOptional({
    example: 'true',
    description:
      'Quando "true", devolve também o patrimônio de cada carteira em "totalValue". Custa um replay do ledger para reconstruir as posições — não pedir quando só os nomes das carteiras interessam.',
  })
  @IsOptional()
  @IsBooleanString()
  includeTotals?: string;
}
