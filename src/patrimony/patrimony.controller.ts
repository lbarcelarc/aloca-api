import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { PatrimonySnapshotService } from './patrimony-snapshot.service';
import {
  BackfillResult,
  CaptureSnapshotDto,
  CaptureSnapshotResult,
  FindSnapshotsQueryDto,
  PatrimonySnapshotPoint,
} from './dto/snapshot.dto';

@ApiTags('patrimony')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('patrimony/snapshots')
export class PatrimonyController {
  constructor(private readonly snapshots: PatrimonySnapshotService) {}

  @Post()
  // 200, e não 201: gravar duas vezes é o caso ESPERADO (o disparo pode
  // repetir), e nem sempre cria algo.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Grava o snapshot de um mês fechado (idempotente)',
    description:
      'Calcula o patrimônio COM DATA DE CORTE no último dia do mês de referência — nunca "o estado de agora", senão rodar no dia 5 gravaria o mês anterior com as operações dos dias 1 a 5 dentro. ' +
      'Default: o último mês fechado; o mês corrente é recusado. ' +
      'Gravar duas vezes é inofensivo: em basis COST o valor é RECALCULADO a partir do ledger (que pode ter mudado por import retroativo) e a resposta diz se mudou; MARKET, quando existir, será imutável, porque preço de uma data passada não é reproduzível. ' +
      'O disparo pode vir de fora (cron-job.org / GitHub Actions), e NÃO precisa ser confiável: a série a custo é reconstruível pelo /backfill.',
  })
  @ApiOkResponse({ type: CaptureSnapshotResult })
  @ApiResponse({
    status: 400,
    description:
      'Mês ainda em aberto, ou basis MARKET (não há cotação no sistema).',
  })
  capture(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CaptureSnapshotDto,
  ) {
    return this.snapshots.capture(user.userId, dto);
  }

  @Post('backfill')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reconstrói a série inteira desde a primeira movimentação',
    description:
      'A série a CUSTO é reconstruível: o ledger tem todas as datas, e o patrimônio a custo numa data passada é função dele. Serve para ter a série completa logo depois de importar um histórico, e para recompor meses em que o disparo mensal falhou. O que NÃO é reconstruível é a série a mercado — daí a existência do campo basis desde a primeira linha.',
  })
  @ApiOkResponse({ type: BackfillResult })
  backfill(@CurrentUser() user: AuthenticatedUser) {
    return this.snapshots.backfill(user.userId);
  }

  @Get()
  @ApiOperation({
    summary: 'Série mensal de patrimônio por classe',
    description:
      'Cada ponto carrega `answers` e `doesNotAnswer`: o rótulo viaja com o dado, não com a documentação, porque patrimônio a custo responde "quanto aportei" e NÃO responde "quanto rendeu". As quatro classes vêm sempre, zeros inclusive — classe zerada é uma linha com 0, não ausência de linha, senão o gráfico interpola por cima da queda.',
  })
  @ApiOkResponse({ type: [PatrimonySnapshotPoint] })
  findSeries(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindSnapshotsQueryDto,
  ) {
    return this.snapshots.findSeries(user.userId, query);
  }
}
