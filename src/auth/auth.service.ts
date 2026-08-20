import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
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
import { CategoriesService } from '../transactions/categories.service';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';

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
    private readonly categoriesService: CategoriesService,
    private readonly dataSource: DataSource,
  ) {}

  async register(dto: RegisterDto, meta?: { userAgent?: string; ip?: string }) {
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing) {
      throw new ConflictException('E-mail já cadastrado');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    // Usuário, carteira Principal e categorias padrão nascem juntos, na
    // mesma transação. A carteira porque walletId é obrigatório em toda
    // aplicação de renda fixa e em toda atribuição de posição; as
    // categorias porque um usuário sem categoria cai numa tela vazia e não
    // consegue lançar a primeira despesa sem antes inventar a própria
    // taxonomia. Os dois são o mesmo tipo de estado quebrado, e o
    // `manager` é o que garante que não exista meio-termo: se qualquer
    // passo falhar, o rollback leva os três.
    const user = await this.dataSource.transaction(async (manager) => {
      const created = await this.usersService.create(
        { email: dto.email, name: dto.name, passwordHash },
        manager,
      );
      await this.walletsService.createDefault(created.id, manager);
      await this.categoriesService.createDefaults(created.id, manager);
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

  /**
   * Troca de senha com o usuário já autenticado — não existe recuperação
   * por e-mail neste projeto (não há infraestrutura de e-mail), então este
   * é o único caminho.
   *
   * A senha atual é exigida mesmo com o access token válido: sem isso, um
   * token vazado viraria tomada de conta permanente, porque quem o roubou
   * poderia trocar a senha e trancar o dono do lado de fora.
   *
   * TODOS os refresh tokens são revogados, inclusive o de quem chamou. O
   * motivo mais comum para trocar senha é suspeita de vazamento; se as
   * sessões antigas sobrevivessem, quem tivesse um refresh token seguiria
   * entrando por até o prazo de validade dele, e a troca de senha viraria
   * falsa sensação de segurança. Para não deslogar quem acabou de trocar,
   * um par NOVO é emitido depois da revogação e devolvido na resposta — o
   * front só substitui os tokens que já tem.
   *
   * Limite conhecido: o access token é JWT stateless e continua válido até
   * expirar (JWT_ACCESS_EXPIRES_IN, hoje minutos). Revogar refresh token
   * não o mata. Fechar essa janela exigiria denylist de `jti` em Redis,
   * que é trabalho próprio e não faz parte disto.
   */
  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    meta?: { userAgent?: string; ip?: string },
  ): Promise<TokenPair> {
    const user = await this.usersService.findByIdWithPassword(userId);
    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }

    const currentMatches = await bcrypt.compare(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!currentMatches) {
      throw new UnauthorizedException('Senha atual incorreta');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'A nova senha deve ser diferente da senha atual',
      );
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.usersService.updatePassword(user.id, passwordHash);

    // Revogar ANTES de emitir: na ordem inversa, o par novo nasceria já
    // revogado junto com os antigos.
    await this.revokeAllRefreshTokens(user.id);

    return this.issueTokenPair(user.id, user.email, meta);
  }

  private async revokeAllRefreshTokens(userId: string): Promise<void> {
    await this.refreshTokens.update(
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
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
