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

const REDEMPTION_RESULT_EXAMPLE = {
  daysElapsed: 800,
  businessDays: 545,
  grossYield: '3237.20',
  grossValue: '13237.20',
  iofRate: '0',
  iofWithheld: '0.00',
  irRate: '15',
  irWithheld: '485.58',
  netValue: '12751.62',
  coverage: {
    indexType: 'CDI',
    from: '2024-06-18',
    through: '2026-08-25',
    coveredThrough: '2026-08-25',
    complete: true,
    businessDays: 545,
    source: 'BCB_SGS_12',
    note: 'Rendimento apurado sobre 545 dia(s) útil(eis) de CDI, com a série completa até 2026-08-25.',
  },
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
    description:
      'Duas formas de contratar a taxa, e elas coexistem em definitivo:\n\n' +
      '- `rateMode: RESOLVED` (default, e o que vale se o campo for omitido): a taxa efetiva anualizada vem pronta em `contractedRate`.\n' +
      '- `rateMode: INDEXED`: o contrato é um percentual do indexador em `indexPercentage` (ex: "115" para 115% do CDI) e o rendimento é resolvido pela série real do Banco Central. Só CDI por ora.\n\n' +
      'Os campos são recusados com a razão escrita quando não combinam com o modo — nunca ignorados em silêncio.',
  })
  @ApiOkResponse({ description: 'Aplicação criada com status ATIVA.' })
  @ApiResponse({
    status: 400,
    description:
      'Combinação inválida de rateMode e taxa: RESOLVED sem contractedRate, ' +
      'INDEXED sem indexPercentage, os dois campos juntos, ou INDEXED com ' +
      'indexador diferente de CDI.',
  })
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
      'Rendimento bruto -> IOF regressivo (só CDB, só dentro de 30 dias) -> base do IR já líquida de IOF -> IR pela tabela regressiva -> valor líquido. LCI/LCA saem isentas de IOF e IR.\n\n' +
      'O rendimento bruto tem duas origens: em rateMode RESOLVED, juros compostos da taxa efetiva sobre dias CORRIDOS/365; em INDEXED, o produtório da série real do CDI sobre os dias ÚTEIS do período (base 252), com o percentual contratado incidindo sobre a taxa diária.\n\n' +
      'ATENÇÃO às DUAS contagens de dias na resposta: `businessDays` é o expoente do rendimento indexado, e `daysElapsed` (dias corridos) é o que define as alíquotas de IOF e IR. Trocar uma pela outra muda a alíquota sem que nenhum total denuncie.\n\n' +
      'Em INDEXED, `coverage` diz até onde a série do CDI alcançou. Simular ACEITA cobertura incompleta (nada é extrapolado: o rendimento é apurado só até `coverage.coveredThrough`); registrar o resgate não.',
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
  @ApiResponse({
    status: 503,
    description:
      'Aplicação indexada e série do CDI indisponível: o Banco Central não ' +
      'respondeu e não há histórico gravado para o período. O rendimento não é ' +
      'zero, é desconhecido — e por isso a rota recusa em vez de responder.',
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
  @ApiResponse({
    status: 409,
    description:
      'Aplicação indexada com cobertura de CDI incompleta até a data do ' +
      'resgate. O resgate grava valores finais: registrar agora congelaria um ' +
      'número menor que o devido. A saída é aguardar a publicação da série ou ' +
      'usar simulate-redemption.',
  })
  @ApiResponse({
    status: 503,
    description: 'Série do CDI indisponível — ver simulate-redemption.',
  })
  redeem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RedeemApplicationDto,
  ) {
    return this.fixedIncomeService.redeem(id, user.userId, dto);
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
