import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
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
import { BudgetsService } from './budgets.service';
import { UpsertBudgetDto } from './dto/upsert-budget.dto';
import { FindBudgetsQueryDto } from './dto/find-budgets-query.dto';

@ApiTags('budgets')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('budgets')
export class BudgetsController {
  constructor(private readonly budgetsService: BudgetsService) {}

  @Post()
  @ApiOperation({
    summary: 'Cria ou atualiza o orçamento de uma categoria num mês',
    description:
      'Uma linha por (categoria, mês) — chamar de novo atualiza o limite existente.',
  })
  @ApiResponse({ status: 201, description: 'Orçamento criado ou atualizado.' })
  @ApiResponse({ status: 404, description: 'Categoria não encontrada.' })
  upsert(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpsertBudgetDto) {
    return this.budgetsService.upsert(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista os orçamentos de um mês com o gasto real já agregado',
    description:
      'O campo "spent" é calculado em tempo real a partir das transações do mês, não denormalizado.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de orçamentos do mês, com spent calculado.',
  })
  findForMonth(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindBudgetsQueryDto,
  ) {
    return this.budgetsService.findForMonth(user.userId, query.month);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Remove um orçamento' })
  @ApiResponse({ status: 200, description: 'Orçamento removido.' })
  @ApiResponse({ status: 404, description: 'Orçamento não encontrado.' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.budgetsService.remove(id, user.userId);
  }
}
