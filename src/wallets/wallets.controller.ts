import {
  Body,
  Controller,
  Delete,
  Get,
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
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { WalletsService } from './wallets.service';
import { CreateWalletDto } from './dto/create-wallet.dto';
import { UpdateWalletDto } from './dto/update-wallet.dto';
import { TransferPositionDto } from './dto/transfer-position.dto';
import { FindWalletsQueryDto } from './dto/find-wallets-query.dto';

@ApiTags('wallets')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('wallets')
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Post()
  @ApiOperation({
    summary: 'Cria uma carteira',
    description:
      'Carteira é um pote com saldo exclusivo, para separar patrimônio por intenção. É um eixo organizacional: não afeta custódia, preço médio nem apuração fiscal.',
  })
  @ApiResponse({ status: 201, description: 'Carteira criada.' })
  @ApiResponse({
    status: 409,
    description: 'Já existe carteira com esse nome.',
  })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateWalletDto) {
    return this.walletsService.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista as carteiras do usuário',
    description:
      'A carteira Principal vem primeiro. Com "includeTotals=true", cada carteira traz "totalValue" — o patrimônio dela, com posições a CUSTO (não a mercado) e renda fixa a valor de mercado-modelo (juros compostos até hoje). É a mesma base mista do "totalPatrimony" do /ai-insights/summary. Carteira sem conteúdo vem com "0.00".',
  })
  @ApiQuery({
    name: 'includeTotals',
    required: false,
    description:
      'Quando "true", inclui o patrimônio de cada carteira. Custa um replay do ledger — pedir só quando o total for exibido.',
  })
  @ApiResponse({ status: 200, description: 'Lista de carteiras.' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindWalletsQueryDto,
  ) {
    return this.walletsService.findAll(
      user.userId,
      query.includeTotals === 'true',
    );
  }

  @Get('assignments')
  @ApiOperation({
    summary: 'Lista as posições (ativo + custodiante) atribuídas a carteiras',
    description:
      'Cada par ativo+custodiante aparece no máximo uma vez — uma posição pertence a exatamente uma carteira.',
  })
  @ApiQuery({
    name: 'walletId',
    required: false,
    description: 'Filtra por carteira.',
  })
  @ApiResponse({ status: 200, description: 'Lista de atribuições.' })
  listAssignments(
    @CurrentUser() user: AuthenticatedUser,
    @Query('walletId') walletId?: string,
  ) {
    return this.walletsService.listAssignments(user.userId, walletId);
  }

  @Post('transfer-position')
  @ApiOperation({
    summary: 'Transfere uma posição inteira para outra carteira',
    description:
      'Troca de rótulo: não cria operação, não é evento tributável e não altera quantidade nem preço médio. Uma posição inteira (ativo + custodiante) muda de carteira — não é possível dividir a mesma posição entre carteiras.',
  })
  @ApiResponse({ status: 201, description: 'Posição transferida.' })
  @ApiResponse({
    status: 404,
    description: 'Carteira ou posição não encontrada.',
  })
  transferPosition(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TransferPositionDto,
  ) {
    return this.walletsService.transferPosition(user.userId, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Busca uma carteira pelo id' })
  @ApiResponse({ status: 200, description: 'Carteira encontrada.' })
  @ApiResponse({ status: 404, description: 'Carteira não encontrada.' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.walletsService.findOne(user.userId, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Renomeia uma carteira' })
  @ApiResponse({ status: 200, description: 'Carteira atualizada.' })
  @ApiResponse({
    status: 409,
    description: 'Já existe carteira com esse nome.',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWalletDto,
  ) {
    return this.walletsService.update(user.userId, id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove uma carteira vazia',
    description:
      'Recusado se a carteira ainda tem posições atribuídas ou aplicações de renda fixa ativas — apagar não move patrimônio silenciosamente. A carteira Principal nunca pode ser removida.',
  })
  @ApiResponse({ status: 200, description: 'Carteira removida.' })
  @ApiResponse({
    status: 400,
    description: 'Tentativa de remover a carteira Principal.',
  })
  @ApiResponse({
    status: 409,
    description: 'Carteira ainda tem conteúdo atribuído.',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.walletsService.remove(user.userId, id);
  }
}
