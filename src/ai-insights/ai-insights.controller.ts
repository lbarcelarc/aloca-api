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
import { AiInsightsService } from './ai-insights.service';

@ApiTags('ai-insights')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('ai-insights')
export class AiInsightsController {
  constructor(private readonly aiInsightsService: AiInsightsService) {}

  @Get('summary')
  @ApiOperation({
    summary: 'Resumo interpretativo do patrimônio, rebalanceamento e fiscal',
    description:
      'O LLM só recebe números já calculados pelo backend e nunca calcula nada — ele interpreta e escreve texto. Se a chamada ao LLM falhar, "insight" volta null e os dados numéricos brutos ainda são retornados em "data".',
  })
  @ApiOkResponse({
    description:
      'Dados numéricos brutos + texto interpretativo (ou null se o LLM falhar).',
  })
  getSummary(@CurrentUser() user: AuthenticatedUser) {
    return this.aiInsightsService.getSummary(user.userId);
  }
}
