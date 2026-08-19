import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';

@ApiTags('users')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Retorna o perfil do usuário autenticado' })
  @ApiResponse({
    status: 200,
    description: 'Perfil do usuário (sem o hash de senha).',
    schema: {
      example: {
        id: '2dc256e2-cae7-4a05-98f6-14e0f0ab5dd1',
        email: 'arthur.godoy@example.com',
        name: 'Arthur Godoy Bezerra',
        baseCurrency: 'BRL',
        timezone: 'America/Sao_Paulo',
        emailVerifiedAt: null,
        createdAt: '2026-01-05T12:00:00.000Z',
        updatedAt: '2026-01-05T12:00:00.000Z',
        deletedAt: null,
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Token de acesso ausente, inválido ou expirado.',
  })
  async me(@CurrentUser() user: AuthenticatedUser) {
    const found = await this.usersService.findById(user.userId);
    return found;
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Edita o perfil do usuário autenticado',
    description:
      'Só `name` e `timezone`. `baseCurrency` NÃO é editável: ela não é formatação, é a moeda em que o ledger inteiro já está denominado, e não existe conversão de câmbio no projeto — trocá-la mudaria em silêncio o significado de todo o histórico, inclusive da apuração de IR. Ver o docblock de UpdateProfileDto.',
  })
  @ApiResponse({
    status: 200,
    description: 'Perfil atualizado (sem o hash de senha).',
  })
  @ApiResponse({
    status: 400,
    description:
      'Nenhum campo informado, nome fora de 2-120 caracteres, ou timezone que não é um fuso IANA válido.',
  })
  @ApiResponse({
    status: 401,
    description: 'Token de acesso ausente, inválido ou expirado.',
  })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(user.userId, dto);
  }
}
