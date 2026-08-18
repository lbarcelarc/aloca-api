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
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { GoalsService } from './goals.service';
import { CreateGoalDto } from './dto/create-goal.dto';
import { UpdateGoalDto } from './dto/update-goal.dto';
import { GoalResponseDto } from './dto/goal-response.dto';

@ApiTags('goals')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('goals')
export class GoalsController {
  constructor(private readonly goalsService: GoalsService) {}

  @Post()
  @ApiOperation({
    summary: 'Cria uma meta financeira',
    description:
      'O valor acumulado não é lançado manualmente: a meta aponta para uma fonte (patrimônio total, classe de ativo ou custodiante) e é lida do patrimônio real. MANUAL existe só para dinheiro não modelado no sistema.',
  })
  @ApiResponse({
    status: 201,
    description: 'Meta criada, já com o progresso calculado.',
    type: GoalResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'sourceType incoerente com os campos de fonte informados.',
  })
  @ApiResponse({ status: 404, description: 'Custodiante não encontrado.' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateGoalDto) {
    return this.goalsService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista todas as metas do usuário com o progresso calculado',
    description:
      'O progresso é calculado em tempo real a partir da fonte de cada meta, não denormalizado. Metas cujo alvo já foi alcançado são promovidas a ATINGIDA nesta leitura.',
  })
  @ApiResponse({ status: 200, type: [GoalResponseDto] })
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.goalsService.findAll(user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Consulta uma meta com o progresso calculado' })
  @ApiResponse({ status: 200, type: GoalResponseDto })
  @ApiResponse({ status: 404, description: 'Meta não encontrada.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goalsService.findOne(user.userId, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Atualiza nome, valor-alvo, data-alvo ou o valor de meta MANUAL',
    description:
      'A fonte (sourceType e seus campos) é imutável — trocar de fonte muda o significado do progresso, inclusive de meta já atingida; nesse caso, criar outra meta.',
  })
  @ApiResponse({ status: 200, type: GoalResponseDto })
  @ApiResponse({
    status: 400,
    description: 'manualAmount enviado em meta que não é MANUAL.',
  })
  @ApiResponse({ status: 404, description: 'Meta não encontrada.' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGoalDto,
  ) {
    return this.goalsService.update(user.userId, id, dto);
  }

  @Patch(':id/cancel')
  @ApiOperation({ summary: 'Cancela uma meta em andamento' })
  @ApiResponse({ status: 200, type: GoalResponseDto })
  @ApiResponse({ status: 400, description: 'Meta já atingida.' })
  @ApiResponse({ status: 404, description: 'Meta não encontrada.' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goalsService.cancel(user.userId, id);
  }

  @Patch(':id/reopen')
  @ApiOperation({ summary: 'Reabre uma meta cancelada' })
  @ApiResponse({ status: 200, type: GoalResponseDto })
  @ApiResponse({ status: 400, description: 'Meta não está cancelada.' })
  @ApiResponse({ status: 404, description: 'Meta não encontrada.' })
  reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goalsService.reopen(user.userId, id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Remove uma meta' })
  @ApiResponse({ status: 200, description: 'Meta removida.' })
  @ApiResponse({ status: 404, description: 'Meta não encontrada.' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goalsService.remove(user.userId, id);
  }
}
