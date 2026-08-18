import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { AuditService } from './audit.service';
import { FindAuditLogsQueryDto } from './dto/find-audit-logs-query.dto';
import { PaginatedAuditLogsDto } from './dto/audit-log-response.dto';

@ApiTags('audit')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @ApiOperation({
    summary: 'Histórico de alterações de um registro',
    description:
      'Responde "o que aconteceu com esse registro": criação, alterações campo a campo e exclusão, do mais recente para o mais antigo. ' +
      'Só entities que afetam patrimônio, apuração fiscal ou progresso de meta são auditadas. ' +
      'Histórico de registro de outro usuário devolve lista vazia.',
  })
  @ApiResponse({
    status: 200,
    description: 'Histórico paginado do registro.',
    type: PaginatedAuditLogsDto,
  })
  @ApiResponse({
    status: 400,
    description: 'entityName fora da lista de entities auditadas.',
  })
  findForRecord(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindAuditLogsQueryDto,
  ): Promise<PaginatedAuditLogsDto> {
    return this.auditService.findForRecord(user.userId, query);
  }
}
