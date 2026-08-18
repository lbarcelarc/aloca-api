import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';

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

  private extractMeta(req: Request) {
    return {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    };
  }
}
