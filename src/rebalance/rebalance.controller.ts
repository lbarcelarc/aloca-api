import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import Decimal from 'decimal.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { RebalanceService } from './rebalance.service';
import { CreateAllocationTargetDto } from './dto/create-allocation-target.dto';
import { UpdateAllocationTargetDto } from './dto/update-allocation-target.dto';
import { SimulateRebalanceDto } from './dto/simulate-rebalance.dto';

const SIMULATION_EXAMPLE = {
  currentTotalPatrimony: '9000.00',
  contributionAmount: '1000.00',
  newTotalPatrimony: '10000.00',
  totalAllocatedTargetPercentage: '100.00',
  unallocatedAmount: '0.00',
  recommendations: [
    {
      assetClass: 'ACAO',
      assetId: '63ad6111-e315-4edb-8b2a-93873fa44835',
      assetTicker: 'PETR4',
      targetPercentage: '60.00',
      currentValue: '6000.00',
      targetValue: '6000.00',
      gap: '0.00',
      suggestedAmount: '600.00',
      note: null,
    },
  ],
  alerts: [],
};

@ApiTags('rebalance')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('rebalance')
export class RebalanceController {
  constructor(private readonly rebalanceService: RebalanceService) {}

  @Post('targets')
  @ApiOperation({
    summary: 'Cria uma meta de alocação, por ativo específico OU por classe',
    description:
      'Exatamente um de assetId/assetClass. A soma das metas ativas do usuário nunca pode passar de 100%.',
  })
  @ApiResponse({ status: 201, description: 'Meta criada.' })
  @ApiResponse({
    status: 400,
    description:
      'assetId e assetClass informados juntos (ou nenhum dos dois), percentual fora de (0,100], ou soma das metas passaria de 100%.',
  })
  @ApiResponse({ status: 404, description: 'Ativo não encontrado.' })
  @ApiResponse({
    status: 409,
    description:
      'Já existe meta de alocação para esse ativo ou para essa classe.',
  })
  createTarget(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAllocationTargetDto,
  ) {
    return this.rebalanceService.create(user.userId, dto);
  }

  @Get('targets')
  @ApiOperation({ summary: 'Lista as metas de alocação do usuário' })
  @ApiOkResponse({ description: 'Lista de metas.' })
  findAllTargets(@CurrentUser() user: AuthenticatedUser) {
    return this.rebalanceService.findAll(user.userId);
  }

  @Patch('targets/:id')
  @ApiOperation({ summary: 'Atualiza o percentual-alvo de uma meta' })
  @ApiOkResponse({ description: 'Meta atualizada.' })
  @ApiResponse({ status: 404, description: 'Meta de alocação não encontrada.' })
  @ApiResponse({
    status: 400,
    description:
      'Percentual fora de (0,100], ou soma das metas passaria de 100%.',
  })
  updateTarget(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAllocationTargetDto,
  ) {
    return this.rebalanceService.update(id, user.userId, dto);
  }

  @Delete('targets/:id')
  @ApiOperation({ summary: 'Remove uma meta de alocação' })
  @ApiOkResponse({ description: 'Meta removida.' })
  @ApiResponse({ status: 404, description: 'Meta de alocação não encontrada.' })
  removeTarget(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.rebalanceService.remove(id, user.userId);
  }

  @Post('simulate')
  @ApiOperation({
    summary: 'Simula um novo aporte contra as metas de alocação',
    description:
      'Soma o aporte ao patrimônio atual (posições de ações/cripto + renda fixa ativa a mercado-modelo), calcula o gap de cada meta e retorna as compras recomendadas — nunca sugere venda. Também sinaliza classes/ativos significativamente acima da meta.',
  })
  @ApiOkResponse({
    description: 'Recomendações de compra + alertas de concentração.',
    schema: { example: SIMULATION_EXAMPLE },
  })
  simulate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SimulateRebalanceDto,
  ) {
    return this.rebalanceService.simulate(
      user.userId,
      new Decimal(dto.contributionAmount),
      dto.concentrationThresholdPercentage
        ? new Decimal(dto.concentrationThresholdPercentage)
        : undefined,
    );
  }
}
