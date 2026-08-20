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
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { CategoriesService } from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { FindCategoriesQueryDto } from './dto/find-categories-query.dto';

@ApiTags('transactions')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Post()
  @ApiOperation({ summary: 'Cria uma categoria de receita ou despesa' })
  @ApiResponse({ status: 201, description: 'Categoria criada.' })
  @ApiResponse({
    status: 409,
    description:
      'Já existe uma categoria com esse nome para esse tipo. Se a que ocupa o nome estiver ARQUIVADA, a mensagem diz isso e sugere desarquivar — arquivar não libera o nome.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.categoriesService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista as categorias do usuário',
    description:
      'Por default lista SÓ as ativas — é o que o formulário de lançamento precisa. Use ?includeArchived=true na tela de categorias, que precisa exibir as arquivadas para poder desarquivá-las.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de categorias, ordenada por nome.',
  })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindCategoriesQueryDto,
  ) {
    return this.categoriesService.findAll(
      user.userId,
      query.shouldIncludeArchived,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma categoria pelo id' })
  @ApiResponse({ status: 200, description: 'Categoria encontrada.' })
  @ApiResponse({ status: 404, description: 'Categoria não encontrada.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.categoriesService.findOne(id, user.userId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Atualiza nome, cor ou ícone de uma categoria' })
  @ApiResponse({ status: 200, description: 'Categoria atualizada.' })
  @ApiResponse({ status: 404, description: 'Categoria não encontrada.' })
  @ApiResponse({
    status: 409,
    description: 'Já existe uma categoria com esse nome para esse tipo.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.categoriesService.update(id, user.userId, dto);
  }

  @Post(':id/archive')
  // 200, não o 201 que o @Post dá por default: isto é transição de estado
  // de um recurso que já existe, nada é criado. (O resto do projeto tem a
  // inconsistência oposta — /redeem e /transfer-* respondem 201 com Swagger
  // dizendo 200 —, mas mudá-los quebraria contrato que o front já consome.)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Arquiva uma categoria',
    description:
      'Categoria arquivada some da seleção de lançamentos novos e continua valendo nos históricos. É o caminho para se livrar de uma categoria que não pode ser excluída (padrão da conta, ou com histórico). Idempotente.',
  })
  @ApiResponse({ status: 200, description: 'Categoria arquivada.' })
  @ApiResponse({ status: 404, description: 'Categoria não encontrada.' })
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.categoriesService.archive(id, user.userId);
  }

  @Post(':id/unarchive')
  // 200, não o 201 que o @Post dá por default: isto é transição de estado
  // de um recurso que já existe, nada é criado. (O resto do projeto tem a
  // inconsistência oposta — /redeem e /transfer-* respondem 201 com Swagger
  // dizendo 200 —, mas mudá-los quebraria contrato que o front já consome.)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Desarquiva uma categoria',
    description:
      'Nunca falha por colisão de nome: o nome ficou reservado enquanto ela estava arquivada. Idempotente.',
  })
  @ApiResponse({ status: 200, description: 'Categoria desarquivada.' })
  @ApiResponse({ status: 404, description: 'Categoria não encontrada.' })
  unarchive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.categoriesService.unarchive(id, user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove (soft delete) uma categoria sem histórico',
    description:
      'Recusa com 409 se a categoria for padrão da conta, se tiver lançamento (de QUALQUER status, inclusive cancelado) ou se tiver orçamento. Em todos esses casos a saída é arquivar. Transações já pagas mantêm o nome via categoryNameSnapshot mesmo após a exclusão.',
  })
  @ApiResponse({ status: 204, description: 'Categoria removida.' })
  @ApiResponse({ status: 404, description: 'Categoria não encontrada.' })
  @ApiResponse({
    status: 409,
    description:
      'Categoria padrão da conta, ou com lançamento/orçamento vinculado. A mensagem sugere arquivar.',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.categoriesService.remove(id, user.userId);
  }
}
