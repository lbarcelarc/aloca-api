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
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { RecurrencesService } from './recurrences.service';
import { CreateRecurrenceDto } from './dto/create-recurrence.dto';
import { UpdateRecurrenceDto } from './dto/update-recurrence.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';

@ApiTags('recurrences')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('recurrences')
export class RecurrencesController {
  constructor(private readonly recurrences: RecurrencesService) {}

  @Post()
  @ApiOperation({
    summary: 'Cria uma regra de lançamento recorrente',
    description:
      'A regra gera lançamentos comuns até um horizonte (12 meses em conta ' +
      'de caixa, 2 em cartão) e os completa sozinha conforme o tempo passa. ' +
      'Os lançamentos gerados são editáveis, pagáveis e excluíveis pelas ' +
      'rotas de lançamento de sempre. Em cartão, a competência e o ' +
      'vencimento saem da regra de fechamento e firstDueDate é recusado.',
  })
  @ApiResponse({
    status: 201,
    description: 'Regra criada e série materializada.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Fim por data E por contagem juntos; firstDueDate em cartão ou ' +
      'ausente em conta de caixa; início num mês que já passou.',
  })
  @ApiResponse({ status: 409, description: 'Conta ou categoria arquivada.' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateRecurrenceDto,
  ) {
    return this.recurrences.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista as regras de recorrência',
    description:
      'Completa a série antes de responder: é aqui que o horizonte avança, ' +
      'sem CRON. Regra encerrada (fim por data já passado) sai da lista ' +
      'por default.',
  })
  @ApiQuery({ name: 'includeEnded', required: false, example: false })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('includeEnded') includeEnded?: string,
  ) {
    return this.recurrences.findAll(user.userId, includeEnded === 'true');
  }

  @Get(':id')
  @ApiOperation({ summary: 'Uma regra de recorrência' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.recurrences.findOne(id, user.userId);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edita a regra E as ocorrências futuras ainda pendentes',
    description:
      'As duas metades na mesma transação de banco: a regra (que fabrica ' +
      'os meses que ainda não existem) e as ocorrências futuras já ' +
      'geradas. Ocorrência PAGA nunca é tocada — fato consumado não muda ' +
      'retroativamente. Para editar a partir de um mês específico, use ' +
      'PATCH /transactions/:id/series ancorado naquela ocorrência.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRecurrenceDto,
  ) {
    return this.recurrences.update(id, user.userId, dto);
  }

  @Post(':id/resume')
  @ApiOperation({
    summary: 'Retoma uma regra suspensa',
    description:
      'A regra se suspende sozinha quando a conta ou a categoria é ' +
      'arquivada, e voltar é ato explícito: se voltasse sozinha ao ' +
      'desarquivar, meses de ocorrências apareceriam de uma vez.',
  })
  resume(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.recurrences.resume(id, user.userId);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Encerra a regra',
    description:
      'As ocorrências futuras pendentes saem; as passadas e as pagas ficam, ' +
      'com o vínculo preservado. Responde 200 com recibo, e não 204: sem ' +
      'lixeira e sem desfazer, o que a resposta não disser ninguém ' +
      'consegue perguntar depois.',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.recurrences.remove(id, user.userId);
  }
}
