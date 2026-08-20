import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { DashboardService } from './dashboard.service';

const SUMMARY_EXAMPLE = {
  totalPatrimony: '125430.55',
  compositionByClass: [
    { assetClass: 'ACAO', value: '75430.55', percentage: '60.14' },
    { assetClass: 'RENDA_FIXA', value: '50000.00', percentage: '39.86' },
  ],
  taxLastMonth: {
    referenceMonth: '2026-07-01',
    totalTaxDueViaDarf: '0.00',
    totalIrWithheldAtSource: '132.45',
    darfDueDate: '2026-08-31',
  },
  generatedAt: '2026-08-20T13:45:10.123Z',
};

@ApiTags('dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('summary')
  @ApiOperation({
    summary:
      'Números da tela Início: patrimônio, composição e fiscal do mês anterior',
    description:
      'Fonte única do dashboard. Substituiu o campo "data" do antigo GET /ai-insights/summary, removido junto com aquele módulo. ' +
      'Não chama LLM e não gasta token. ' +
      'Resposta PLANA (sem o invólucro "data"): o aninhamento existia só para separar os números do irmão "insight". ' +
      'Não traz alerta de concentração — ele dependia de metas de alocação, e o módulo de rebalanceamento foi removido.',
  })
  @ApiOkResponse({
    description:
      'Valores monetários como string de escala fixa. "taxLastMonth" volta null quando a apuração do mês anterior falha — o resto da resposta continua válido.',
    schema: { example: SUMMARY_EXAMPLE },
  })
  getSummary(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.getSummary(user.userId);
  }
}
