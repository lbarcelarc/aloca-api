import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditLog } from './entities/audit-log.entity';
import { FindAuditLogsQueryDto } from './dto/find-audit-logs-query.dto';
import {
  AuditLogDto,
  PaginatedAuditLogsDto,
} from './dto/audit-log-response.dto';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly logs: Repository<AuditLog>,
  ) {}

  /**
   * Histórico de um registro específico, do mais recente para o mais antigo.
   *
   * O `userId` do token entra sempre no where: pedir o histórico de um
   * registro de outro usuário devolve lista vazia, e não 404 — 404 e 200
   * vazio não vazam nada diferente, e vazio é o que a consulta naturalmente
   * produz sem precisar de checagem extra que alguém possa remover.
   */
  async findForRecord(
    userId: string,
    query: FindAuditLogsQueryDto,
  ): Promise<PaginatedAuditLogsDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const limit = query.limit ?? DEFAULT_LIMIT;

    const [logs, total] = await this.logs.findAndCount({
      where: {
        userId,
        entityName: query.entityName,
        entityId: query.entityId,
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data: logs.map((log) => AuditLogDto.fromEntity(log)),
      total,
      page,
      limit,
    };
  }
}
