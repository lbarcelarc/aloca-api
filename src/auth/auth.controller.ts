import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser } from './decorators/current-user.decorator';
import type { AuthenticatedUser } from './strategies/jwt.strategy';

const AUTH_TOKENS_EXAMPLE = {
  user: {
    id: '2dc256e2-cae7-4a05-98f6-14e0f0ab5dd1',
    email: 'arthur.godoy@example.com',
    name: 'Arthur Godoy Bezerra',
  },
  accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  refreshToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
};

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiOperation({
    summary: 'Cadastra um novo usuário e já retorna o par de tokens',
  })
  @ApiResponse({
    status: 201,
    description: 'Usuário criado com sucesso.',
    schema: { example: AUTH_TOKENS_EXAMPLE },
  })
  @ApiResponse({
    status: 400,
    description: 'DTO inválido (email malformado, senha curta, etc).',
  })
  @ApiResponse({
    status: 409,
    description: 'Já existe um usuário cadastrado com esse e-mail.',
  })
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.authService.register(dto, this.extractMeta(req));
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Autentica um usuário existente' })
  @ApiResponse({
    status: 200,
    description: 'Login efetuado com sucesso.',
    schema: { example: AUTH_TOKENS_EXAMPLE },
  })
  @ApiResponse({ status: 401, description: 'E-mail ou senha inválidos.' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, this.extractMeta(req));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotaciona o par de tokens a partir de um refresh token válido',
  })
  @ApiResponse({
    status: 200,
    description:
      'Novo par de tokens emitido; o refresh token usado é revogado.',
    schema: {
      example: {
        accessToken: AUTH_TOKENS_EXAMPLE.accessToken,
        refreshToken: AUTH_TOKENS_EXAMPLE.refreshToken,
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Refresh token inválido, expirado ou já revogado.',
  })
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.authService.refresh(dto.refreshToken, this.extractMeta(req));
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoga um refresh token' })
  @ApiResponse({
    status: 200,
    description:
      'Token revogado (idempotente: não erra se já estava revogado).',
    schema: { example: { success: true } },
  })
  logout(@Body() dto: RefreshTokenDto) {
    return this.authService.logout(dto.refreshToken);
  }

  // Único endpoint de auth atrás do guard: os outros existem justamente
  // para quem ainda não tem (ou perdeu) o token.
  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Troca a senha do usuário autenticado',
    description:
      'Exige a senha atual mesmo com o token válido — sem isso, um access token vazado viraria tomada de conta permanente. ' +
      'TODOS os refresh tokens do usuário são revogados (as outras sessões caem), e um par NOVO é devolvido para quem chamou não ser deslogado. ' +
      'Ressalva: o access token já emitido é stateless e continua válido até expirar.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Senha alterada. Par de tokens novo — o front deve substituir os que tinha.',
    schema: {
      example: {
        accessToken: AUTH_TOKENS_EXAMPLE.accessToken,
        refreshToken: AUTH_TOKENS_EXAMPLE.refreshToken,
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Nova senha fora da política, ou igual à senha atual.',
  })
  @ApiResponse({
    status: 401,
    description: 'Token ausente/inválido, ou senha atual incorreta.',
  })
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.authService.changePassword(
      user.userId,
      dto,
      this.extractMeta(req),
    );
  }

  private extractMeta(req: Request) {
    return {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    };
  }
}
