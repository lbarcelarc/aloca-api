import { Controller, Get, UseGuards } from '@nestjs/common';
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
}
