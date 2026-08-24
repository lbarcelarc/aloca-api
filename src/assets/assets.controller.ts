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
import { AssetsService } from './assets.service';
import { CreateAssetDto } from './dto/create-asset.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';

@ApiTags('assets')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('assets')
export class AssetsController {
  constructor(private readonly assetsService: AssetsService) {}

  @Post()
  @ApiOperation({
    summary: 'Cadastra um ativo (ação, BDR, cripto ou renda fixa)',
  })
  @ApiResponse({ status: 201, description: 'Ativo criado.' })
  @ApiResponse({
    status: 409,
    description: 'Já existe um ativo com esse ticker/classe para esse usuário.',
  })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAssetDto) {
    return this.assetsService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista os ativos do usuário' })
  @ApiResponse({
    status: 200,
    description: 'Lista de ativos, ordenada por ticker.',
  })
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.findAll(user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca um ativo pelo id' })
  @ApiResponse({ status: 200, description: 'Ativo encontrado.' })
  @ApiResponse({ status: 404, description: 'Ativo não encontrado.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.assetsService.findOne(id, user.userId);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Atualiza nome ou moeda de um ativo',
    description:
      'Ticker e classe são imutáveis — identificam o ativo nas operations.',
  })
  @ApiResponse({ status: 200, description: 'Ativo atualizado.' })
  @ApiResponse({ status: 404, description: 'Ativo não encontrado.' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAssetDto,
  ) {
    return this.assetsService.update(id, user.userId, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove (soft delete) um ativo sem operações',
    description:
      'Recusado com 409 se houver operação do ativo: a FK é RESTRICT, mas ' +
      'soft delete é UPDATE e não a dispara — o histórico ficaria ' +
      'apontando para cadastro apagado.',
  })
  @ApiResponse({ status: 200, description: 'Ativo removido.' })
  @ApiResponse({ status: 404, description: 'Ativo não encontrado.' })
  @ApiResponse({ status: 409, description: 'O ativo tem operações.' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.assetsService.remove(id, user.userId);
  }
}
