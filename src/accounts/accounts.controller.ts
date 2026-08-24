import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import { AccountsService } from './accounts.service';
import { AccountBalanceService } from './account-balance.service';
import { CardInvoiceService } from './card-invoice.service';
import { CardInvoice } from './dto/card-invoice.dto';
import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { FindAccountsQueryDto } from './dto/find-accounts-query.dto';
import {
  AccountWithBalance,
  AccountsBalanceSummary,
} from './dto/account-balance.dto';

@ApiTags('accounts')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('accounts')
export class AccountsController {
  constructor(
    private readonly accountsService: AccountsService,
    private readonly balanceService: AccountBalanceService,
    private readonly invoiceService: CardInvoiceService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Cria uma conta de caixa',
    description:
      'initialBalance e initialDate são o saldo que a conta tinha na data informada — normalmente o que o banco mostra hoje. Não há conta criada automaticamente no cadastro: esses dois números só o dono sabe.',
  })
  @ApiResponse({ status: 201, description: 'Conta criada.' })
  @ApiResponse({
    status: 409,
    description:
      'Já existe uma conta com esse nome. Se a que ocupa o nome estiver ARQUIVADA, a mensagem diz isso e sugere desarquivar — arquivar não libera o nome.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAccountDto,
  ) {
    return this.accountsService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista as contas do usuário COM o saldo atual de cada uma',
    description:
      'O saldo é derivado a cada leitura (saldo inicial + lançamentos PAGOS de initialDate em diante), nunca materializado. Por default lista só as ativas — use ?includeArchived=true na tela de contas.',
  })
  @ApiOkResponse({ type: [AccountWithBalance] })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindAccountsQueryDto,
  ) {
    return this.balanceService.getBalances(
      user.userId,
      query.shouldIncludeArchived,
    );
  }

  // ATENÇÃO À ORDEM: precisa vir ANTES de @Get(':id'). O Nest casa as
  // rotas na ordem de declaração, e depois de ':id' a string "summary"
  // cairia no ParseUUIDPipe, respondendo 400 em vez de chamar este
  // handler. Mesma armadilha de GET /transactions/summary.
  @Get('summary')
  @ApiOperation({
    summary: 'Saldo consolidado de todas as contas ativas',
    description:
      'O "quanto eu tenho agora" da tela Início. Soma o currentBalance das contas ativas; arquivadas ficam de fora, de propósito.',
  })
  @ApiOkResponse({ type: AccountsBalanceSummary })
  getSummary(@CurrentUser() user: AuthenticatedUser) {
    return this.balanceService.getSummary(user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma conta pelo id (sem saldo)' })
  @ApiResponse({ status: 200, description: 'Conta encontrada.' })
  @ApiResponse({ status: 404, description: 'Conta não encontrada.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accountsService.findOne(id, user.userId);
  }

  @Get(':id/invoices')
  @ApiOperation({
    summary: 'Meses de fatura que este cartão tem',
    description:
      'Mais recente primeiro. A fatura é DERIVADA das transações — não ' +
      'existe tabela de faturas —, então esta lista é o conjunto de ' +
      'competências que o cartão alcançou.',
  })
  @ApiResponse({ status: 200, description: 'Lista de meses (YYYY-MM-01).' })
  @ApiResponse({
    status: 400,
    description: 'A conta não é um cartão de crédito.',
  })
  listInvoices(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.invoiceService.listMonths(id, user.userId);
  }

  @Get(':id/invoices/:month')
  @ApiOperation({
    summary: 'Uma fatura do cartão',
    description:
      'O mês é o de VENCIMENTO, não o de fechamento — e a convenção sai ' +
      'no próprio payload (`convention`), para a tela nunca precisar ' +
      'inferi-la. Aceita YYYY-MM ou YYYY-MM-DD.',
  })
  @ApiOkResponse({ type: CardInvoice })
  @ApiResponse({
    status: 400,
    description: 'A conta não é um cartão, ou o mês está mal formado.',
  })
  getInvoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('month') month: string,
  ) {
    return this.invoiceService.getInvoice(id, user.userId, month);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Atualiza nome, tipo ou (só sem lançamentos) o saldo inicial',
    description:
      'name e type são sempre editáveis. initialBalance e initialDate só enquanto a conta não tiver nenhum lançamento — depois disso reescrevê-los deslocaria o saldo atual inteiro sem deixar rastro, e a correção certa é um lançamento de ajuste.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Conta atualizada. Se closingDay ou dueDay mudaram, a resposta traz ' +
      'closingRuleChangeWarning dizendo o que a mudança NÃO fez: nenhuma ' +
      'fatura é reatribuída.',
  })
  @ApiResponse({ status: 404, description: 'Conta não encontrada.' })
  @ApiResponse({
    status: 409,
    description:
      'Nome já usado, ou tentativa de reescrever o saldo inicial de uma conta que já tem lançamento.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccountDto,
  ) {
    return this.accountsService.update(id, user.userId, dto);
  }

  @Post(':id/archive')
  // 200, não o 201 do @Post: transição de estado de um recurso que já
  // existe, nada é criado. Mesmo desenho de /categories/:id/archive.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Arquiva uma conta',
    description:
      'Conta arquivada some da seleção de lançamentos novos, sai do saldo consolidado e continua valendo no histórico. É a saída para uma conta com lançamentos, que não pode ser excluída. Idempotente. RECUSA conta com saldo diferente de zero: como ela sai do consolidado, o dinheiro sumiria do total sem ter sido gasto — transfira o saldo antes (POST /transactions/transfer).',
  })
  @ApiResponse({ status: 200, description: 'Conta arquivada.' })
  @ApiResponse({ status: 404, description: 'Conta não encontrada.' })
  @ApiResponse({
    status: 409,
    description:
      'Conta com saldo diferente de zero. Transfira o saldo para outra conta antes de arquivar.',
  })
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accountsService.archive(id, user.userId);
  }

  @Post(':id/unarchive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Desarquiva uma conta',
    description:
      'Nunca falha por colisão de nome: o nome ficou reservado enquanto ela estava arquivada. Idempotente.',
  })
  @ApiResponse({ status: 200, description: 'Conta desarquivada.' })
  @ApiResponse({ status: 404, description: 'Conta não encontrada.' })
  unarchive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accountsService.unarchive(id, user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove (soft delete) uma conta sem lançamentos',
    description:
      'Recusa com 409 se houver lançamento de QUALQUER status. Como transactions.accountId é NOT NULL, não existe o equivalente ao SET NULL das categorias: a saída é arquivar.',
  })
  @ApiResponse({ status: 204, description: 'Conta removida.' })
  @ApiResponse({ status: 404, description: 'Conta não encontrada.' })
  @ApiResponse({
    status: 409,
    description: 'Conta com lançamento vinculado. A mensagem sugere arquivar.',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accountsService.remove(id, user.userId);
  }
}
