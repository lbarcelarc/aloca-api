import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { OperationType } from '../entities/operation.entity';

export class FindOperationsQueryDto {
  @ApiPropertyOptional({ example: '63ad6111-e315-4edb-8b2a-93873fa44835' })
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @ApiPropertyOptional({ example: '30c30e2f-11f2-4a2e-adb4-58846e1cca29' })
  @IsOptional()
  @IsUUID()
  custodianId?: string;

  @ApiPropertyOptional({ enum: OperationType, example: OperationType.BUY })
  @IsOptional()
  @IsEnum(OperationType)
  type?: OperationType;
}
