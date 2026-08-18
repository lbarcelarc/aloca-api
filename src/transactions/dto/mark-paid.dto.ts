import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional } from 'class-validator';

export class MarkTransactionPaidDto {
  @ApiPropertyOptional({
    example: '2026-08-10T14:30:00.000Z',
    description: 'Data/hora do pagamento. Default: agora.',
  })
  @IsOptional()
  @IsDateString()
  paidAt?: string;
}
