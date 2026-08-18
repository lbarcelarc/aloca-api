import { ApiProperty } from '@nestjs/swagger';
import { AuditAction, AuditLog } from '../entities/audit-log.entity';

export class AuditLogDto {
  @ApiProperty({ example: '4b0a5c6d-7e8f-4a1b-9c2d-3e4f5a6b7c8d' })
  id: string;

  @ApiProperty({ example: 'Operation' })
  entityName: string;

  @ApiProperty({ example: '63ad6111-e315-4edb-8b2a-93873fa44835' })
  entityId: string;

  @ApiProperty({ enum: AuditAction, example: AuditAction.UPDATE })
  action: AuditAction;

  @ApiProperty({
    description:
      'Só os campos que mudaram. CREATE tem before null; DELETE tem after null (e portanto guarda o estado final). Valor monetário vem como string, nunca como número.',
    example: {
      status: { before: 'PENDING', after: 'PAID' },
      amount: { before: '150.00', after: '162.35' },
    },
  })
  changes: Record<string, { before: unknown; after: unknown }>;

  @ApiProperty({ example: '2026-08-18T14:32:10.412Z' })
  createdAt: Date;

  static fromEntity(log: AuditLog): AuditLogDto {
    return {
      id: log.id,
      entityName: log.entityName,
      entityId: log.entityId,
      action: log.action,
      changes: log.changes,
      createdAt: log.createdAt,
    };
  }
}

export class PaginatedAuditLogsDto {
  @ApiProperty({ type: [AuditLogDto], description: 'Mais recente primeiro.' })
  data: AuditLogDto[];

  @ApiProperty({ example: 37 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;
}
