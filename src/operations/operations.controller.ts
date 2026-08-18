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
import { OperationsService } from './operations.service';
import { CreateOperationDto } from './dto/create-operation.dto';
import { FindOperationsQueryDto } from './dto/find-operations-query.dto';

@ApiTags('operations')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations')
export class OperationsController {
  constructor(private readonly operationsService: OperationsService) {}

  @Post()
  @ApiOperation({
    summary:
      'Registra um evento no ledger (compra, venda, split, bonificação, dividendo/JCP)',
    description:
      'SELL é validado contra a custódia disponível NAQUELA corretora específica — nunca agregada entre corretoras.',
  })
  @ApiResponse({ status: 201, description: 'Operação registrada.' })
  @ApiResponse({
    status: 404,
    description: 'Ativo ou corretora/custodiante não encontrada.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Venda excede a custódia disponível nessa corretora, quantidade/valor <= 0, ou splitRatioFrom igual a splitRatioTo.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOperationDto,
  ) {
    return this.operationsService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista as operações do usuário, com filtros opcionais',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de operações, mais recente primeiro.',
  })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindOperationsQueryDto,
  ) {
    return this.operationsService.findAll(user.userId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma operação pelo id' })
  @ApiResponse({ status: 200, description: 'Operação encontrada.' })
  @ApiResponse({ status: 404, description: 'Operação não encontrada.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.operationsService.findOne(id, user.userId);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove (soft delete) uma operação',
    description:
      'A posição é sempre recalculada a partir do ledger vigente — remover uma operação retroativa pode alterar o histórico de custódia/PM de operações posteriores.',
  })
  @ApiResponse({ status: 200, description: 'Operação removida.' })
  @ApiResponse({ status: 404, description: 'Operação não encontrada.' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.operationsService.remove(id, user.userId);
  }
}
