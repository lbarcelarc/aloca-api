import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { UpdateOperationDto } from './dto/update-operation.dto';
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
      'SELL é validado contra a custódia disponível NAQUELA corretora específica — nunca agregada entre corretoras. ' +
      'Informe cashAccountId (opcional, só BUY/SELL) para a operação debitar ou creditar uma conta de caixa: nasce uma TRANSFER vinculada, com o valor financeiro efetivo (quantidade × preço + taxas na compra, − taxas na venda), na mesma transação de banco. Esse lançamento pertence à operação e é imutável na tela de Lançamentos.',
  })
  @ApiResponse({ status: 201, description: 'Operação registrada.' })
  @ApiResponse({
    status: 404,
    description:
      'Ativo, corretora/custodiante ou conta de caixa não encontrada.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Venda excede a custódia disponível nessa corretora, quantidade/valor <= 0, splitRatioFrom igual a splitRatioTo, cashAccountId em operação que não é BUY/SELL, ou taxas maiores que o produto da venda.',
  })
  @ApiResponse({
    status: 409,
    description: 'Conta de caixa arquivada não aceita lançamentos novos.',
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

  @Patch(':id')
  @ApiOperation({
    summary: 'Corrige uma operação já registrada (escopo estreito)',
    description:
      'Editável: quantity, unitPrice, fees, operationDate, notes e cashAccountId. ' +
      'Ativo, corretora e tipo são RECUSADOS com 400 e a razão escrita — trocar o par (ativo, corretora) reescreveria dois ledgers de uma vez; corretora errada se corrige com DELETE + POST. ' +
      'A custódia é revalidada sobre a SÉRIE INTEIRA com a operação já substituída, e a recusa NOMEIA a venda futura que ficaria sem lastro. ' +
      'O movimento de caixa vinculado é sincronizado nos quatro casos (valor, data, ganhou conta, perdeu conta) na MESMA transação — `cashAccountId: null` remove a ponte, omitir mantém. ' +
      'A resposta traz `cashMovementChange`, `detachedFromImportBatch` e, quando o ledger mudou, `snapshotStaleWarning` e `taxAssessmentWarning`: nenhum snapshot é regravado sozinho.',
  })
  @ApiResponse({ status: 200, description: 'Operação corrigida.' })
  @ApiResponse({
    status: 400,
    description:
      'Campo não editável informado, quantidade/preço <= 0, taxas maiores que o produto da venda, campo de compra/venda em operação de outro tipo, ou a edição deixaria uma venda sem custódia.',
  })
  @ApiResponse({
    status: 404,
    description: 'Operação ou conta não encontrada.',
  })
  @ApiResponse({
    status: 409,
    description: 'Conta de caixa arquivada sendo vinculada à operação.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOperationDto,
  ) {
    return this.operationsService.update(id, user.userId, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove (soft delete) uma operação',
    description:
      'A posição é sempre recalculada a partir do ledger vigente — remover uma operação retroativa pode alterar o histórico de custódia/PM de operações posteriores. O movimento de caixa vinculado, se houver, é removido na mesma transação.',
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
