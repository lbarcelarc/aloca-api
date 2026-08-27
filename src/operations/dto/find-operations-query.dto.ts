import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import { OperationType } from '../entities/operation.entity';

export class FindOperationsQueryDto {
  @ApiPropertyOptional({ example: 42 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  assetId?: number;

  @ApiPropertyOptional({ example: 42 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  custodianId?: number;

  @ApiPropertyOptional({ enum: OperationType, example: OperationType.BUY })
  @IsOptional()
  @IsEnum(OperationType)
  type?: OperationType;
}
