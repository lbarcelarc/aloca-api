import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import { QueryFailedError } from 'typeorm';
import { AuthService } from './auth.service';
import { RefreshToken } from './entities/refresh-token.entity';

/**
 * Regressão de um bug visto em produção: `POST /auth/refresh` devolvia 500
 * quando o token novo era emitido no mesmo segundo do token consumido.
 *
 * O payload do refresh token era `{ sub, email, iat, exp }` — nada que varie
 * dentro do mesmo segundo. Dois tokens emitidos para o mesmo usuário no mesmo
 * instante ficavam byte-idênticos, e o insert do hash batia na unique
 * `uq_refresh_tokens_token_hash`.
 *
 * O repositório falso abaixo reproduz essa unique: sem ela o teste passaria
 * mesmo com o bug presente, porque nada em memória impediria dois hashes
 * iguais.
 */

const FIXED_TIME = new Date('2026-08-18T12:00:00.000Z');

const USER = {
  id: '1c335cc5-bc89-45b2-ba70-8649e53f4642',
  email: 'usuario@example.com',
  name: 'Usuario Teste',
};

function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Repositório em memória que honra a unique de `tokenHash`, como o Postgres. */
class FakeRefreshTokenRepository {
  readonly saved: RefreshToken[] = [];
  private readonly hashes = new Set<string>();

  create(data: Partial<RefreshToken>): RefreshToken {
    return { ...data } as RefreshToken;
  }

  save(entity: RefreshToken): Promise<RefreshToken> {
    if (!entity.id) {
      if (this.hashes.has(entity.tokenHash)) {
        return Promise.reject(
          new QueryFailedError(
            'INSERT INTO refresh_tokens',
            [],
            new Error(
              'duplicate key value violates unique constraint "uq_refresh_tokens_token_hash"',
            ),
          ),
        );
      }
      this.hashes.add(entity.tokenHash);
      entity.id = `row-${this.saved.length + 1}`;
      this.saved.push(entity);
    }
    return Promise.resolve(entity);
  }

  findOne(options: {
    where: { tokenHash: string; userId: string };
  }): Promise<RefreshToken | null> {
    const found = this.saved.find(
      (row) =>
        row.tokenHash === options.where.tokenHash &&
        row.userId === options.where.userId &&
        row.revokedAt == null,
    );
    return Promise.resolve(found ?? null);
  }
}

function decode(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  return JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
}

describe('AuthService — emissão de tokens', () => {
  let service: AuthService;
  let refreshTokens: FakeRefreshTokenRepository;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(FIXED_TIME);

    refreshTokens = new FakeRefreshTokenRepository();

    const config = {
      getOrThrow: (key: string) =>
        ({
          JWT_ACCESS_SECRET: 'segredo-de-access',
          JWT_REFRESH_SECRET: 'segredo-de-refresh',
          JWT_ACCESS_EXPIRES_IN: '15m',
          JWT_REFRESH_EXPIRES_IN: '30d',
        })[key],
    } as unknown as ConfigService;

    const users = {
      findByEmail: () => Promise.resolve(null),
      create: () => Promise.resolve(USER),
    };

    const wallets = { createDefault: () => Promise.resolve(undefined) };

    const dataSource = {
      transaction: (work: (manager: unknown) => Promise<unknown>) => work({}),
    };

    service = new AuthService(
      users as never,
      new JwtService({}),
      config,
      refreshTokens as never,
      wallets as never,
      dataSource as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /**
   * O caso que quebrava: o relógio fica parado no mesmo segundo durante os
   * três eventos, então `iat` e `exp` são iguais nos três tokens. Só o `jti`
   * os distingue.
   */
  it('permite dois refreshes consecutivos no mesmo segundo, com tokens distintos', async () => {
    const registered = await service.register({
      email: USER.email,
      password: 'S3nhaForte!23',
      name: USER.name,
    });

    const primeira = await service.refresh(registered.refreshToken);
    const segunda = await service.refresh(primeira.refreshToken);

    const refreshEmitidos = [
      registered.refreshToken,
      primeira.refreshToken,
      segunda.refreshToken,
    ];

    // Mesmo segundo nos três: é isso que tornava os payloads idênticos.
    const instantes = refreshEmitidos.map((token) => decode(token)['iat']);
    expect(new Set(instantes).size).toBe(1);

    expect(new Set(refreshEmitidos).size).toBe(3);
    expect(new Set(refreshEmitidos.map(hashOf)).size).toBe(3);
    expect(refreshTokens.saved).toHaveLength(3);
  });

  it('dá um jti único a cada refresh token emitido', async () => {
    const registered = await service.register({
      email: USER.email,
      password: 'S3nhaForte!23',
      name: USER.name,
    });
    const renovado = await service.refresh(registered.refreshToken);

    const primeiro = decode(registered.refreshToken);
    const segundo = decode(renovado.refreshToken);

    expect(primeiro['jti']).toEqual(expect.any(String));
    expect(segundo['jti']).toEqual(expect.any(String));
    expect(primeiro['jti']).not.toBe(segundo['jti']);
  });

  /**
   * O access token não é persistido e nada no projeto o indexa, então ele não
   * tinha como provocar o 500. Mas dois access tokens emitidos no mesmo
   * segundo também eram idênticos, e qualquer mecanismo futuro que os
   * distinga (denylist, revogação por token) herdaria o mesmo problema.
   */
  it('dá um jti único também a cada access token emitido', async () => {
    const registered = await service.register({
      email: USER.email,
      password: 'S3nhaForte!23',
      name: USER.name,
    });
    const renovado = await service.refresh(registered.refreshToken);

    expect(decode(registered.accessToken)['iat']).toBe(
      decode(renovado.accessToken)['iat'],
    );
    expect(registered.accessToken).not.toBe(renovado.accessToken);
    expect(decode(registered.accessToken)['jti']).not.toBe(
      decode(renovado.accessToken)['jti'],
    );
  });

  it('revoga o refresh token consumido', async () => {
    const registered = await service.register({
      email: USER.email,
      password: 'S3nhaForte!23',
      name: USER.name,
    });
    await service.refresh(registered.refreshToken);

    const consumido = refreshTokens.saved.find(
      (row) => row.tokenHash === hashOf(registered.refreshToken),
    );
    expect(consumido?.revokedAt).toBeInstanceOf(Date);
  });
});
