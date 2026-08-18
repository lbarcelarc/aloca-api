import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { PortfolioService } from './portfolio.service';
import { FindPositionsQueryDto } from './dto/find-positions-query.dto';

const POSITION_EXAMPLE = {
  asset: {
    id: '63ad6111-e315-4edb-8b2a-93873fa44835',
    ticker: 'PETR4',
    class: 'ACAO',
  },
  custodian: {
    id: '30c30e2f-11f2-4a2e-adb4-58846e1cca29',
    name: 'XP Investimentos',
  },
  quantity: '132',
  avgPrice: '4.5454545454545454545',
  totalCost: '600',
};

@ApiTags('portfolio')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('portfolio')
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) {}

  @Get('positions')
  @ApiOperation({
    summary: 'Lista as posições (quantidade + preço médio) do usuário',
    description:
      'Calculado sob demanda por replay do ledger de operations, um par (ativo, corretora) por posição.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de posições.',
    schema: { example: [POSITION_EXAMPLE] },
  })
  listPositions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindPositionsQueryDto,
  ) {
    return this.portfolioService.listPositions(
      user.userId,
      query.includeZero === 'true',
    );
  }

  @Get('positions/:assetId/:custodianId')
  @ApiOperation({ summary: 'Posição de um ativo numa corretora específica' })
  @ApiResponse({
    status: 200,
    description:
      'Posição calculada (quantidade pode ser 0 se totalmente vendida).',
    schema: { example: POSITION_EXAMPLE },
  })
  @ApiResponse({
    status: 404,
    description: 'Ativo ou corretora/custodiante não encontrada.',
  })
  getPosition(
    @CurrentUser() user: AuthenticatedUser,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Param('custodianId', ParseUUIDPipe) custodianId: string,
  ) {
    return this.portfolioService.getPosition(user.userId, assetId, custodianId);
  }
}
