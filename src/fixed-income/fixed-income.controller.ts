import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { FixedIncomeService } from './fixed-income.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { RedeemApplicationDto } from './dto/redeem-application.dto';
import { TransferApplicationWalletDto } from './dto/transfer-application-wallet.dto';

const REDEMPTION_RESULT_EXAMPLE = {
  daysElapsed: 800,
  grossYield: '3237.20',
  grossValue: '13237.20',
  iofRate: '0',
  iofWithheld: '0.00',
  irRate: '15',
  irWithheld: '485.58',
  netValue: '12751.62',
};

@ApiTags('fixed-income')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fixed-income/applications')
export class FixedIncomeController {
  constructor(private readonly fixedIncomeService: FixedIncomeService) {}

  @Post()
  @ApiOperation({
    summary: 'Cadastra uma aplicação de renda fixa (CDB/LCI/LCA)',
  })
  @ApiOkResponse({ description: 'Aplicação criada com status ATIVA.' })
  @ApiResponse({
    status: 404,
    description: 'Corretora/custodiante não encontrada.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateApplicationDto,
  ) {
    return this.fixedIncomeService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista as aplicações de renda fixa do usuário' })
  @ApiOkResponse({ description: 'Lista de aplicações, mais recente primeiro.' })
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.fixedIncomeService.findAll(user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma aplicação pelo id' })
  @ApiOkResponse({ description: 'Aplicação encontrada.' })
  @ApiResponse({ status: 404, description: 'Aplicação não encontrada.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.fixedIncomeService.findOne(id, user.userId);
  }

  @Post(':id/simulate-redemption')
  @ApiOperation({
    summary: 'Simula o resgate numa data — não persiste nada',
    description:
      'Rendimento bruto (juros compostos) -> IOF regressivo (só CDB, só dentro de 30 dias) -> base do IR já líquida de IOF -> IR pela tabela regressiva -> valor líquido. LCI/LCA saem isentas de IOF e IR.',
  })
  @ApiOkResponse({
    description: 'Resultado do cálculo, sem alterar a aplicação.',
    schema: { example: REDEMPTION_RESULT_EXAMPLE },
  })
  @ApiResponse({
    status: 400,
    description:
      'Aplicação já resgatada (encerrada, não simula), ou data de resgate ' +
      'anterior ou igual à data de aplicação.',
  })
  simulateRedemption(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RedeemApplicationDto,
  ) {
    return this.fixedIncomeService.simulateRedemption(id, user.userId, dto);
  }

  @Post(':id/redeem')
  @ApiOperation({
    summary:
      'Registra o resgate: persiste os valores calculados e muda o status para RESGATADA',
  })
  @ApiOkResponse({
    description: 'Aplicação atualizada com os valores do resgate.',
  })
  @ApiResponse({
    status: 400,
    description: 'Aplicação já resgatada, ou data de resgate inválida.',
  })
  redeem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RedeemApplicationDto,
  ) {
    return this.fixedIncomeService.redeem(id, user.userId, dto);
  }

  @Post(':id/transfer-wallet')
  @ApiOperation({
    summary: 'Move a aplicação para outra carteira',
    description:
      'Troca de rótulo organizacional, com a mesma semântica de POST /wallets/transfer-position: não altera rendimento, IOF, IR nem apuração fiscal — walletId não entra em nenhum cálculo. Existe para que uma carteira que recebeu uma aplicação possa ser esvaziada e, então, excluída. Destino igual à carteira atual é no-op.',
  })
  @ApiOkResponse({
    description: 'Aplicação movida para a carteira de destino.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Aplicação já resgatada: está encerrada e não muda mais de carteira.',
  })
  @ApiResponse({
    status: 404,
    description: 'Aplicação ou carteira de destino não encontrada.',
  })
  transferWallet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferApplicationWalletDto,
  ) {
    return this.fixedIncomeService.transferWallet(id, user.userId, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove (soft delete) uma aplicação ainda não resgatada',
  })
  @ApiOkResponse({ description: 'Aplicação removida.' })
  @ApiResponse({
    status: 400,
    description: 'Não é possível excluir uma aplicação já resgatada.',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.fixedIncomeService.remove(id, user.userId);
  }
}
