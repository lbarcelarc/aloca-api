import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { AuditedEntity } from '../entities/audit-log.entity';

export class FindAuditLogsQueryDto {
  @ApiProperty({
    enum: AuditedEntity,
    example: AuditedEntity.Operation,
    description:
      'Entity do registro. Só entities auditadas são aceitas — cadastros de apoio (ativo, custodiante, categoria, carteira) não têm histórico.',
  })
  @IsEnum(AuditedEntity)
  entityName: AuditedEntity;

  @ApiProperty({ example: '63ad6111-e315-4edb-8b2a-93873fa44835' })
  @IsUUID()
  entityId: string;

  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
