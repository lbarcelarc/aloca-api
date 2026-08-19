import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { AiInsightsService } from './ai-insights.service';
import { GetSummaryQueryDto } from './dto/get-summary-query.dto';

@ApiTags('ai-insights')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('ai-insights')
export class AiInsightsController {
  constructor(private readonly aiInsightsService: AiInsightsService) {}

  @Get('summary')
  @ApiOperation({
    summary: 'Resumo numérico do patrimônio, rebalanceamento e fiscal',
    description:
      'Por default responde SÓ os dados calculados ("data"), sem chamar o LLM — é o caminho do dashboard, barato e sem latência de geração. ' +
      'Com ?includeInsight=true acrescenta "insight", o texto interpretativo. ' +
      'O LLM só recebe números já calculados pelo backend e nunca calcula nada. ' +
      'Se a chamada ao LLM falhar, "insight" volta null e os dados brutos ainda são retornados.',
  })
  @ApiOkResponse({
    description:
      'Dados numéricos brutos. A chave "insight" só existe quando ' +
      'includeInsight=true — ausente significa "não foi pedido", null ' +
      'significa "foi pedido e o LLM falhou".',
  })
  @ApiResponse({
    status: 400,
    description:
      'includeInsight com valor diferente das strings "true"/"false".',
  })
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: GetSummaryQueryDto,
  ) {
    return this.aiInsightsService.getSummary(
      user.userId,
      query.shouldIncludeInsight,
    );
  }
}
