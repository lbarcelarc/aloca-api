import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import type { StringValue } from 'ms';
import { DataSource, Repository, IsNull } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { UsersService } from '../users/users.service';
import { RefreshToken } from './entities/refresh-token.entity';
import { RegisterDto } from './dto/register.dto';
import { WalletsService } from '../wallets/wallets.service';
import { LoginDto } from './dto/login.dto';

const BCRYPT_ROUNDS = 12;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectRepository(RefreshToken)
    private readonly refreshTokens: Repository<RefreshToken>,
    private readonly walletsService: WalletsService,
    private readonly dataSource: DataSource,
  ) {}

  async register(dto: RegisterDto, meta?: { userAgent?: string; ip?: string }) {
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing) {
      throw new ConflictException('E-mail já cadastrado');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    // Usuário e carteira Principal nascem juntos, na mesma transação: como
    // walletId é obrigatório em toda aplicação de renda fixa e em toda
    // atribuição de posição, um usuário sem carteira não conseguiria
    // registrar nada. Não existe estado intermediário válido.
    const user = await this.dataSource.transaction(async (manager) => {
      const created = await this.usersService.create(
        { email: dto.email, name: dto.name, passwordHash },
        manager,
      );
      await this.walletsService.createDefault(created.id, manager);
      return created;
    });

    const tokens = await this.issueTokenPair(user.id, user.email, meta);
    return {
      user: { id: user.id, email: user.email, name: user.name },
      ...tokens,
    };
  }

  async login(dto: LoginDto, meta?: { userAgent?: string; ip?: string }) {
    const user = await this.usersService.findByEmailWithPassword(dto.email);
    if (!user) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    const passwordMatches = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    const tokens = await this.issueTokenPair(user.id, user.email, meta);
    return {
      user: { id: user.id, email: user.email, name: user.name },
      ...tokens,
    };
  }

  async refresh(
    refreshTokenValue: string,
    meta?: { userAgent?: string; ip?: string },
  ) {
    let payload: { sub: string; email: string };
    try {
      payload = await this.jwtService.verifyAsync(refreshTokenValue, {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Refresh token inválido');
    }

    const tokenHash = this.hashToken(refreshTokenValue);
    const stored = await this.refreshTokens.findOne({
      where: { tokenHash, userId: payload.sub, revokedAt: IsNull() },
    });

    if (!stored || stored.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Refresh token inválido ou expirado');
    }

    const tokens = await this.issueTokenPair(payload.sub, payload.email, meta);

    stored.revokedAt = new Date();
    await this.refreshTokens.save(stored);

    return tokens;
  }

  async logout(refreshTokenValue: string) {
    const tokenHash = this.hashToken(refreshTokenValue);
    await this.refreshTokens.update(
      { tokenHash, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return { success: true };
  }

  private async issueTokenPair(
    userId: string,
    email: string,
    meta?: { userAgent?: string; ip?: string },
  ): Promise<TokenPair> {
    const payload = { sub: userId, email };

    const accessExpiresIn = this.configService.getOrThrow<string>(
      'JWT_ACCESS_EXPIRES_IN',
    );
    // `jti` distinto por token emitido. Sem ele o payload seria só
    // `{ sub, email, iat, exp }`, e `iat`/`exp` têm granularidade de segundo:
    // dois tokens emitidos para o mesmo usuário no mesmo segundo saíam
    // byte-idênticos. No refresh token isso derrubava a renovação com 500 —
    // o insert do hash batia na unique `uq_refresh_tokens_token_hash`.
    const accessToken = await this.jwtService.signAsync(
      { ...payload, jti: randomUUID() },
      {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: accessExpiresIn as StringValue,
      },
    );

    const refreshExpiresIn = this.configService.getOrThrow<string>(
      'JWT_REFRESH_EXPIRES_IN',
    );
    const refreshToken = await this.jwtService.signAsync(
      { ...payload, jti: randomUUID() },
      {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: refreshExpiresIn as StringValue,
      },
    );

    const entity = this.refreshTokens.create({
      userId,
      tokenHash: this.hashToken(refreshToken),
      expiresAt: new Date(Date.now() + this.parseExpiresInMs(refreshExpiresIn)),
      userAgent: meta?.userAgent ?? null,
      ip: meta?.ip ?? null,
    });
    await this.refreshTokens.save(entity);

    return { accessToken, refreshToken };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Converte strings como "30d", "15m", "12h" em milissegundos. */
  private parseExpiresInMs(value: string): number {
    const match = /^(\d+)([smhd])$/.exec(value);
    if (!match) return 30 * 24 * 60 * 60 * 1000;

    const amount = Number(match[1]);
    const unit = match[2];
    const unitMs = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit];
    return amount * (unitMs ?? 86_400_000);
  }
}
