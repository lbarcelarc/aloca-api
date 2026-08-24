import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { CustodiansService } from './custodians.service';
import { CreateCustodianDto } from './dto/create-custodian.dto';
import { UpdateCustodianDto } from './dto/update-custodian.dto';

@ApiTags('custodians')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('custodians')
export class CustodiansController {
  constructor(private readonly custodiansService: CustodiansService) {}

  @Post()
  @ApiOperation({ summary: 'Cadastra uma corretora/custodiante' })
  @ApiResponse({ status: 201, description: 'Corretora criada.' })
  @ApiResponse({
    status: 409,
    description: 'Já existe uma corretora/custodiante com esse nome.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCustodianDto,
  ) {
    return this.custodiansService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista as corretoras do usuário' })
  @ApiResponse({
    status: 200,
    description: 'Lista de corretoras, ordenada por nome.',
  })
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.custodiansService.findAll(user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma corretora pelo id' })
  @ApiResponse({ status: 200, description: 'Corretora encontrada.' })
  @ApiResponse({
    status: 404,
    description: 'Corretora/custodiante não encontrada.',
  })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.custodiansService.findOne(id, user.userId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Atualiza o nome de uma corretora' })
  @ApiResponse({ status: 200, description: 'Corretora atualizada.' })
  @ApiResponse({
    status: 404,
    description: 'Corretora/custodiante não encontrada.',
  })
  @ApiResponse({
    status: 409,
    description: 'Já existe uma corretora/custodiante com esse nome.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustodianDto,
  ) {
    return this.custodiansService.update(id, user.userId, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove (soft delete) uma corretora sem vínculo',
    description:
      'Recusado com 409 se houver operação ou aplicação de renda fixa na ' +
      'corretora: a FK é RESTRICT, mas soft delete é UPDATE e não a ' +
      'dispara — o histórico ficaria apontando para cadastro apagado.',
  })
  @ApiResponse({ status: 200, description: 'Corretora removida.' })
  @ApiResponse({
    status: 404,
    description: 'Corretora/custodiante não encontrada.',
  })
  @ApiResponse({
    status: 409,
    description: 'A corretora tem operações ou aplicações de renda fixa.',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.custodiansService.remove(id, user.userId);
  }
}
