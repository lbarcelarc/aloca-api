import {
  buildCorsOptions,
  parseOrigins,
  DEFAULT_DEV_ORIGINS,
} from './cors.config';

const silentLogger = { warn: jest.fn() };

describe('buildCorsOptions', () => {
  beforeEach(() => silentLogger.warn.mockClear());

  it('usa a lista de CORS_ORIGIN, com credenciais', () => {
    const options = buildCorsOptions(
      'https://aloca.vercel.app,https://www.aloca.app',
      'production',
      silentLogger,
    );

    expect(options.origin).toEqual([
      'https://aloca.vercel.app',
      'https://www.aloca.app',
    ]);
    expect(options.credentials).toBe(true);
  });

  it('nunca aceita origem "*", mesmo se vier na variável', () => {
    const options = buildCorsOptions('*', 'production', silentLogger);

    // '*' descartado -> lista vazia -> em produção, nenhuma origem liberada.
    expect(options.origin).toBe(false);
    expect(options.credentials).toBe(false);
    expect(silentLogger.warn).toHaveBeenCalled();
  });

  it('não libera nada em produção quando CORS_ORIGIN não está definida', () => {
    const options = buildCorsOptions(undefined, 'production', silentLogger);

    expect(options.origin).toBe(false);
    expect(options.credentials).toBe(false);
    expect(silentLogger.warn).toHaveBeenCalledTimes(1);
  });

  it('libera o localhost do Angular fora de produção', () => {
    const options = buildCorsOptions(undefined, 'development', silentLogger);

    expect(options.origin).toEqual(DEFAULT_DEV_ORIGINS);
    expect(options.credentials).toBe(true);
    expect(silentLogger.warn).not.toHaveBeenCalled();
  });

  it('expõe apenas os métodos e cabeçalhos que a API usa', () => {
    const options = buildCorsOptions(
      'https://aloca.vercel.app',
      'production',
      silentLogger,
    );

    expect(options.methods).toEqual([
      'GET',
      'POST',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ]);
    expect(options.allowedHeaders).toEqual(['Authorization', 'Content-Type']);
  });
});

describe('parseOrigins', () => {
  it('ignora espaços, entradas vazias e curinga', () => {
    expect(parseOrigins(' https://a.app , , * ,https://b.app ')).toEqual([
      'https://a.app',
      'https://b.app',
    ]);
  });

  it('devolve lista vazia para variável ausente ou em branco', () => {
    expect(parseOrigins(undefined)).toEqual([]);
    expect(parseOrigins('   ')).toEqual([]);
  });
});
