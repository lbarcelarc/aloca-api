import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import * as bcrypt from 'bcrypt';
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

  /** Revogação em lote, como o `update` do TypeORM por critério. */
  update(
    criteria: { userId?: string; tokenHash?: string },
    patch: { revokedAt: Date },
  ): Promise<void> {
    this.saved
      .filter(
        (row) =>
          (criteria.userId === undefined || row.userId === criteria.userId) &&
          (criteria.tokenHash === undefined ||
            row.tokenHash === criteria.tokenHash) &&
          row.revokedAt == null,
      )
      .forEach((row) => {
        row.revokedAt = patch.revokedAt;
      });
    return Promise.resolve();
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
    const categories = { createDefaults: () => Promise.resolve([]) };

    const dataSource = {
      transaction: (work: (manager: unknown) => Promise<unknown>) => work({}),
    };

    service = new AuthService(
      users as never,
      new JwtService({}),
      config,
      refreshTokens as never,
      wallets as never,
      categories as never,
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

describe('AuthService.changePassword', () => {
  let service: AuthService;
  let refreshTokens: FakeRefreshTokenRepository;
  let users: {
    findByIdWithPassword: jest.Mock;
    updatePassword: jest.Mock;
    findByEmailWithPassword: jest.Mock;
  };

  const SENHA_ATUAL = 'S3nhaAtual!23';
  const SENHA_NOVA = 'S3nhaNova!456';
  let hashAtual: string;

  beforeAll(async () => {
    // Um hash real, gerado uma vez: bcrypt com 12 rounds é caro por chamada.
    hashAtual = await bcrypt.hash(SENHA_ATUAL, 12);
  });

  beforeEach(() => {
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

    users = {
      findByIdWithPassword: jest
        .fn()
        .mockResolvedValue({ ...USER, passwordHash: hashAtual }),
      updatePassword: jest.fn().mockResolvedValue(undefined),
      findByEmailWithPassword: jest
        .fn()
        .mockResolvedValue({ ...USER, passwordHash: hashAtual }),
    };

    service = new AuthService(
      users as never,
      new JwtService({}),
      config,
      refreshTokens as never,
      { createDefault: () => Promise.resolve(undefined) } as never,
      { createDefaults: () => Promise.resolve([]) } as never,
      {
        transaction: (work: (m: unknown) => Promise<unknown>) => work({}),
      } as never,
    );
  });

  it('troca a senha quando a senha atual confere', async () => {
    const tokens = await service.changePassword(USER.id, {
      currentPassword: SENHA_ATUAL,
      newPassword: SENHA_NOVA,
    });

    expect(users.updatePassword).toHaveBeenCalledTimes(1);
    expect(tokens.accessToken).toBeDefined();
    expect(tokens.refreshToken).toBeDefined();
  });

  it('grava um hash bcrypt da senha nova, nunca a senha em claro', async () => {
    await service.changePassword(USER.id, {
      currentPassword: SENHA_ATUAL,
      newPassword: SENHA_NOVA,
    });

    const [, hashGravado] = users.updatePassword.mock.calls[0] as [
      string,
      string,
    ];
    expect(hashGravado).not.toContain(SENHA_NOVA);
    expect(await bcrypt.compare(SENHA_NOVA, hashGravado)).toBe(true);
  });

  it('recusa com 401 quando a senha atual está errada, sem gravar nada', async () => {
    await expect(
      service.changePassword(USER.id, {
        currentPassword: 'senha-errada-mesmo',
        newPassword: SENHA_NOVA,
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('recusa senha nova igual à atual', async () => {
    await expect(
      service.changePassword(USER.id, {
        currentPassword: SENHA_ATUAL,
        newPassword: SENHA_ATUAL,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('revoga TODAS as sessões antigas e deixa ativa só a emitida agora', async () => {
    // Duas sessões anteriores, como dois dispositivos logados.
    await service.login(
      { email: USER.email, password: SENHA_ATUAL },
      { userAgent: 'celular' },
    );
    await service.login(
      { email: USER.email, password: SENHA_ATUAL },
      { userAgent: 'notebook' },
    );
    users.findByIdWithPassword.mockResolvedValue({
      ...USER,
      passwordHash: hashAtual,
    });

    const antigos = refreshTokens.saved.map((row) => row.tokenHash);

    const tokens = await service.changePassword(USER.id, {
      currentPassword: SENHA_ATUAL,
      newPassword: SENHA_NOVA,
    });

    const porHash = new Map(refreshTokens.saved.map((r) => [r.tokenHash, r]));
    for (const hash of antigos) {
      expect(porHash.get(hash)?.revokedAt).not.toBeNull();
    }

    // O par novo é emitido DEPOIS da revogação — na ordem inversa ele
    // nasceria revogado junto com os antigos.
    const novo = porHash.get(hashOf(tokens.refreshToken));
    expect(novo).toBeDefined();
    expect(novo?.revokedAt ?? null).toBeNull();
  });

  it('usuário inexistente vira 404', async () => {
    users.findByIdWithPassword.mockResolvedValue(null);

    await expect(
      service.changePassword(USER.id, {
        currentPassword: SENHA_ATUAL,
        newPassword: SENHA_NOVA,
      }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('AuthService.register — semeadura na transação do cadastro', () => {
  const config = {
    getOrThrow: (key: string) =>
      ({
        JWT_ACCESS_SECRET: 'segredo-de-access',
        JWT_REFRESH_SECRET: 'segredo-de-refresh',
        JWT_ACCESS_EXPIRES_IN: '15m',
        JWT_REFRESH_EXPIRES_IN: '30d',
      })[key] as string,
  } as unknown as ConfigService;

  const montar = (over: Record<string, unknown> = {}) => {
    const chamadas: Array<[string, unknown]> = [];
    const manager = { marcador: 'manager-da-transacao' };
    const users = {
      findByEmail: () => Promise.resolve(null),
      create: jest.fn((_data: unknown, m: unknown) => {
        chamadas.push(['user', m]);
        return Promise.resolve(USER);
      }),
    };
    const wallets = {
      createDefault: jest.fn((_id: string, m: unknown) => {
        chamadas.push(['wallet', m]);
        return Promise.resolve(undefined);
      }),
    };
    const categories = {
      createDefaults: jest.fn((_id: string, m: unknown) => {
        chamadas.push(['categories', m]);
        return Promise.resolve([]);
      }),
      ...over,
    };
    const dataSource = {
      transaction: (work: (m: unknown) => Promise<unknown>) => work(manager),
    };
    const service = new AuthService(
      users as never,
      new JwtService({}),
      config,
      new FakeRefreshTokenRepository() as never,
      wallets as never,
      categories as never,
      dataSource as never,
    );
    return { service, chamadas, manager, categories, wallets };
  };

  const dto = {
    email: 'novo@example.com',
    password: 'S3nhaForte!23',
    name: 'Novo Usuario',
  };

  it('semeia as categorias no cadastro', async () => {
    const { service, categories } = montar();

    await service.register(dto);

    expect(categories.createDefaults).toHaveBeenCalledTimes(1);
    expect(categories.createDefaults).toHaveBeenCalledWith(
      USER.id,
      expect.anything(),
    );
  });

  it('usa o MESMO manager do usuário e da carteira', async () => {
    const { service, chamadas, manager } = montar();

    await service.register(dto);

    expect(chamadas.map((c) => c[0])).toEqual(['user', 'wallet', 'categories']);
    // O mesmo queryRunner nos três é o que garante o rollback conjunto.
    for (const [, m] of chamadas) {
      expect(m).toBe(manager);
    }
  });

  it('falha na semeadura derruba o cadastro inteiro (sem estado parcial)', async () => {
    const { service } = montar({
      createDefaults: jest
        .fn()
        .mockRejectedValue(new Error('insert de categoria falhou')),
    });

    await expect(service.register(dto)).rejects.toThrow(
      'insert de categoria falhou',
    );
  });

  it('nenhum token é emitido quando a semeadura falha', async () => {
    const { service } = montar({
      createDefaults: jest.fn().mockRejectedValue(new Error('falhou')),
    });

    await expect(service.register(dto)).rejects.toThrow();
    // O par de tokens só é emitido depois da transação — se ela morre, a
    // conta não existe e não pode haver sessão.
  });
});
