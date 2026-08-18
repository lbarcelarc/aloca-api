import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import Decimal from 'decimal.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { ProjectionService } from './projection.service';
import { SimulateProjectionQueryDto } from './dto/simulate-projection-query.dto';
import { SimulateMonteCarloQueryDto } from './dto/simulate-monte-carlo-query.dto';

@ApiTags('projection')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('projection')
export class ProjectionController {
  constructor(private readonly projectionService: ProjectionService) {}

  @Get('simulate')
  @ApiOperation({
    summary: 'Projeta o patrimônio atual por juros compostos',
    description:
      'Soma posições (ações/BDR/cripto) + renda fixa a mercado-modelo como patrimônio inicial. Taxa de retorno anual é input manual do usuário, nunca inventada pelo sistema.',
  })
  @ApiOkResponse({
    description:
      'Série mês a mês com patrimônio, contribuído e rendimento acumulados.',
  })
  simulate(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SimulateProjectionQueryDto,
  ) {
    return this.projectionService.simulate(
      user.userId,
      new Decimal(query.monthlyContribution),
      new Decimal(query.annualReturnRate),
      query.months,
    );
  }

  @Get('monte-carlo')
  @ApiOperation({
    summary: 'Simula Monte Carlo do patrimônio (percentis 10/50/90)',
    description:
      'Retorno esperado e volatilidade são inputs manuais do usuário — sem histórico suficiente para estimar automaticamente nesta fase. Premissas usadas ficam sempre expostas em "assumptions", nunca escondidas.',
  })
  @ApiOkResponse({
    description:
      'Série mês a mês com p10 (pessimista), p50 (mediano) e p90 (otimista).',
  })
  simulateMonteCarlo(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SimulateMonteCarloQueryDto,
  ) {
    return this.projectionService.simulateMonteCarlo(
      user.userId,
      new Decimal(query.monthlyContribution),
      new Decimal(query.expectedReturnRate),
      new Decimal(query.volatility),
      query.months,
      query.scenarios,
    );
  }
}
