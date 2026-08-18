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
import { CategoriesService } from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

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
    description: 'Já existe uma categoria com esse nome para esse tipo.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.categoriesService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista as categorias do usuário' })
  @ApiResponse({
    status: 200,
    description: 'Lista de categorias, ordenada por nome.',
  })
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.categoriesService.findAll(user.userId);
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

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove (soft delete) uma categoria',
    description:
      'Transações já pagas mantêm o nome da categoria via categoryNameSnapshot, mesmo após a exclusão.',
  })
  @ApiResponse({ status: 200, description: 'Categoria removida.' })
  @ApiResponse({ status: 404, description: 'Categoria não encontrada.' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.categoriesService.remove(id, user.userId);
  }
}
