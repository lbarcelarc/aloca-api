import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
  BackfillDto,
  BackfillResult,
  CaptureSnapshotDto,
  CaptureSnapshotResult,
  FindSnapshotsQueryDto,
  PatrimonySnapshotPoint,
  RemoveSnapshotParamsDto,
  RemoveSnapshotQueryDto,
  RemoveSnapshotResult,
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
      'Mês ainda em aberto — snapshot de mês que ainda muda não seria ponto estável.',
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
      'A série a CUSTO é reconstruível do ledger, que tem todas as datas. A série a MERCADO passou a ser reconstruível também, do fechamento histórico de cada mês — antes só era capturável, e é essa mudança que fez o disparo mensal virar conveniência em vez de integridade nas duas séries. Serve para ter a série completa logo depois de importar um histórico, e para recompor meses em que o disparo falhou.',
  })
  @ApiOkResponse({ type: BackfillResult })
  @ApiResponse({
    status: 409,
    description:
      'basis MARKET com evento corporativo que a bolsa registrou e o ledger não tem. A recusa é da série INTEIRA, nomeando ticker, data e razão: cada ponto é a soma de todos os papéis, então um papel defasado erraria todos os pontos.',
  })
  backfill(@CurrentUser() user: AuthenticatedUser, @Body() dto: BackfillDto) {
    return this.snapshots.backfill(user.userId, dto.basis);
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

  /**
   * A rota que faltava para o 409 de MARKET fazer sentido: ele manda
   * apagar a linha, e até aqui não havia como apagar linha nenhuma.
   */
  @Delete(':month')
  @ApiOperation({
    summary: 'Remove o ponto de um mês de uma série',
    description:
      'Existe porque um ponto MARKET gravado errado era PERMANENTE: a série a mercado é imutável para não trocar histórico pela foto de hoje, e sem remoção o número errado ficava para sempre. Um ponto errado é pior que ponto nenhum — série mais curta é honesta, número errado não. ' +
      'O default é basis COST, que é reversível (o ledger reconstrói); remover MARKET exige nomear a base, porque fora do mês recém-fechado é perda definitiva. ' +
      'A resposta devolve o ponto removido: para MARKET, ela é o único registro que resta do número apagado.',
  })
  @ApiOkResponse({ type: RemoveSnapshotResult })
  @ApiResponse({
    status: 404,
    description:
      'Não há ponto para esse mês nessa base — quase sempre mês ou basis trocados.',
  })
  removeSnapshot(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: RemoveSnapshotParamsDto,
    @Query() query: RemoveSnapshotQueryDto,
  ) {
    return this.snapshots.remove(user.userId, params.month, query.basis);
  }
}
