import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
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
import { TransactionsService } from './transactions.service';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { CreateTransferDto } from './dto/create-transfer.dto';
import { CreateCardPurchaseDto } from './dto/create-card-purchase.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { UpdateTransactionSeriesDto } from './dto/update-transaction-series.dto';
import { MarkTransactionPaidDto } from './dto/mark-paid.dto';
import { FindTransactionsQueryDto } from './dto/find-transactions-query.dto';
import {
  TransactionsSummary,
  TransactionsSummaryQueryDto,
} from './dto/transactions-summary.dto';

@ApiTags('transactions')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Cria uma transação (opcionalmente parcelada)',
    description:
      'Quando installmentTotal > 1, gera N registros vinculados por parentTransactionId — a última parcela absorve o resíduo de arredondamento.',
  })
  @ApiResponse({
    status: 201,
    description: 'Transação (ou lista de parcelas) criada.',
  })
  @ApiResponse({
    status: 404,
    description: 'Categoria ou conta não encontrada.',
  })
  @ApiResponse({
    status: 400,
    description: 'Tipo da transação não corresponde ao tipo da categoria.',
  })
  @ApiResponse({
    status: 409,
    description: 'Categoria ou conta arquivada não aceita lançamento novo.',
  })
  @ApiResponse({
    status: 400,
    description:
      'A conta é um CREDIT_CARD: compra no cartão é POST ' +
      '/transactions/card-purchase, porque a competência e o vencimento ' +
      'saem da regra de fechamento, não do cliente.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTransactionDto,
  ) {
    return this.transactionsService.create(user.userId, dto);
  }

  @Post('card-purchase')
  @ApiOperation({
    summary: 'Registra uma compra no cartão de crédito',
    description:
      'A fatura é DERIVADA da data da compra pelo dia de fechamento do ' +
      'cartão, e congelada na linha — mudar o fechamento depois não ' +
      'reatribui nada. Nasce PAGA na data da compra: no cartão o dinheiro ' +
      'anda na hora, e o pagamento ao banco é outro evento (uma ' +
      'transferência para o cartão). Parcelada, cada parcela cai na fatura ' +
      'seguinte e todas nascem pagas — o limite foi comprometido inteiro. ' +
      'Use type=INCOME para estorno, que é evento novo e cai na fatura ' +
      'aberta na data em que aconteceu.',
  })
  @ApiResponse({
    status: 201,
    description: 'Compra registrada; array com uma linha por parcela.',
  })
  @ApiResponse({
    status: 400,
    description:
      'A conta não é CREDIT_CARD (use POST /transactions), ou o tipo não ' +
      'corresponde ao da categoria.',
  })
  @ApiResponse({
    status: 404,
    description: 'Categoria ou conta não encontrada.',
  })
  @ApiResponse({
    status: 409,
    description: 'Categoria ou cartão arquivado não aceita lançamento novo.',
  })
  createCardPurchase(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCardPurchaseDto,
  ) {
    return this.transactionsService.createCardPurchase(user.userId, dto);
  }

  @Post('transfer')
  @ApiOperation({
    summary: 'Cria uma transferência entre duas contas do usuário',
    description:
      'UM registro com conta de origem e de destino, não duas linhas. Não tem categoria e não é parcelável: transferência não é gasto, é o mesmo dinheiro mudando de conta. Fica fora de income/expense em /transactions/summary e fora do gasto por categoria do orçamento. Nasce PENDING — o dinheiro só troca de conta no saldo quando ela é marcada como paga.',
  })
  @ApiResponse({ status: 201, description: 'Transferência criada.' })
  @ApiResponse({
    status: 404,
    description: 'Conta de origem ou destino não encontrada.',
  })
  @ApiResponse({
    status: 400,
    description: 'Origem e destino iguais.',
  })
  @ApiResponse({
    status: 409,
    description: 'Conta arquivada não aceita transferência nova.',
  })
  createTransfer(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTransferDto,
  ) {
    return this.transactionsService.createTransfer(user.userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista transações, com filtros opcionais' })
  @ApiResponse({
    status: 200,
    description: 'Lista de transações, ordenada por vencimento.',
  })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindTransactionsQueryDto,
  ) {
    return this.transactionsService.findAll(user.userId, query);
  }

  // ATENÇÃO À ORDEM: precisa vir ANTES de @Get(':id'). O Nest casa as rotas
  // na ordem de declaração, e depois de ':id' a string "summary" cairia no
  // ParseIntPipe, respondendo 400 em vez de chamar este handler.
  @Get('summary')
  @ApiOperation({
    summary: 'Totais de receitas e despesas do mês, por status',
    description:
      'Agregado calculado no banco — existe para o front não precisar somar dinheiro em JS (float é proibido em valor monetário). ' +
      '`total` é PENDING + PAID: CANCELED vem no payload para a tela poder exibi-lo, mas nunca é somado. ' +
      'Cada parcela conta como uma linha, na competência dela. ' +
      '`byCategory` decompõe `expense` por categoria e fecha com `expense.total` sob os mesmos filtros — a conferência vem no próprio bloco. ' +
      'Os filtros `accountId` e `categoryId` valem para o resumo INTEIRO, byCategory incluído: com eles, os totais são do recorte, não do mês.',
  })
  @ApiOkResponse({
    description:
      'Totais por tipo e status, mais o saldo (receitas - despesas).',
    type: TransactionsSummary,
  })
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TransactionsSummaryQueryDto,
  ) {
    return this.transactionsService.getSummary(user.userId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma transação pelo id' })
  @ApiResponse({ status: 200, description: 'Transação encontrada.' })
  @ApiResponse({ status: 404, description: 'Transação não encontrada.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.transactionsService.findOne(id, user.userId);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edita uma única transação/parcela',
    description: 'Só permitido enquanto o status for PENDING.',
  })
  @ApiResponse({ status: 200, description: 'Transação atualizada.' })
  @ApiResponse({
    status: 404,
    description: 'Transação ou categoria não encontrada.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Transação não está PENDING, ou tipo da categoria não corresponde ao tipo da transação.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTransactionDto,
  ) {
    return this.transactionsService.update(id, user.userId, dto);
  }

  @Patch(':id/series')
  @ApiOperation({
    summary: 'Edita em lote a parcela indicada e as futuras da mesma série',
    description:
      'Só afeta parcelas PENDING — parcelas pagas ou canceladas nunca são tocadas.',
  })
  @ApiResponse({ status: 200, description: 'Parcelas atualizadas.' })
  @ApiResponse({
    status: 404,
    description: 'Transação ou categoria não encontrada.',
  })
  updateSeries(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTransactionSeriesDto,
  ) {
    return this.transactionsService.updateSeries(id, user.userId, dto);
  }

  @Patch(':id/pay')
  @ApiOperation({ summary: 'Marca uma transação PENDING como paga' })
  @ApiResponse({ status: 200, description: 'Transação marcada como PAID.' })
  @ApiResponse({ status: 404, description: 'Transação não encontrada.' })
  @ApiResponse({
    status: 400,
    description: 'Só é possível marcar como paga uma transação PENDING.',
  })
  markPaid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MarkTransactionPaidDto,
  ) {
    return this.transactionsService.markPaid(id, user.userId, dto);
  }

  @Patch(':id/unpay')
  @ApiOperation({
    summary: 'Desfaz o pagamento de uma transação PAID (volta a PENDING)',
    description:
      'É o caminho para CORRIGIR ou EXCLUIR um lançamento já pago, que a edição bloqueia. Desfaça o pagamento, corrija o valor (ou exclua) e pague de novo. Enquanto estiver PENDING o valor sai do saldo da conta, que é a verdade: o valor certo ainda não foi informado. Use para erro de REGISTRO (anotou errado o que aconteceu uma vez); diferença REAL — o banco cobrou e estornou depois — são dois eventos, e o segundo é um lançamento novo comum.',
  })
  @ApiResponse({
    status: 200,
    description: 'Pagamento desfeito, transação PENDING.',
  })
  @ApiResponse({ status: 404, description: 'Transação não encontrada.' })
  @ApiResponse({
    status: 400,
    description: 'Só é possível desfazer o pagamento de uma transação PAID.',
  })
  unpay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.transactionsService.unpay(id, user.userId);
  }

  @Patch(':id/cancel')
  @ApiOperation({ summary: 'Cancela uma transação' })
  @ApiResponse({ status: 200, description: 'Transação marcada como CANCELED.' })
  @ApiResponse({ status: 404, description: 'Transação não encontrada.' })
  @ApiResponse({
    status: 400,
    description: 'Não é possível cancelar uma transação já paga.',
  })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.transactionsService.cancel(id, user.userId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Remove (soft delete) uma transação' })
  @ApiResponse({ status: 200, description: 'Transação removida.' })
  @ApiResponse({ status: 404, description: 'Transação não encontrada.' })
  @ApiResponse({
    status: 400,
    description: 'Não é possível excluir uma transação já paga.',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.transactionsService.remove(id, user.userId);
  }
}
