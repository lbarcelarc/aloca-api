import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { OperationType } from '../entities/operation.entity';

export class FindOperationsQueryDto {
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @IsOptional()
  @IsUUID()
  custodianId?: string;

  @IsOptional()
  @IsEnum(OperationType)
  type?: OperationType;
}
