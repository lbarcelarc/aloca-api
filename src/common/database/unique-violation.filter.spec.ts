import { ArgumentsHost, ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { UniqueViolationFilter } from './unique-violation.filter';

/**
 * O filtro é a rede que impede unique nova de voltar a vazar 500. Testa-se
 * a tradução em si; o caminho HTTP fica com o BaseExceptionFilter do Nest,
 * que é chamado com a exceção já convertida.
 */
describe('UniqueViolationFilter', () => {
  let filter: UniqueViolationFilter;
  let superCatch: jest.SpyInstance;

  const host = {} as ArgumentsHost;

  const queryError = (driverError: Record<string, unknown>) =>
    new QueryFailedError('INSERT ...', [], driverError as unknown as Error);

  beforeEach(() => {
    filter = new UniqueViolationFilter();
    // BaseExceptionFilter.catch é o que efetivamente escreve a resposta;
    // aqui só interessa COM QUE exceção ele foi chamado.
    const base = Object.getPrototypeOf(UniqueViolationFilter.prototype) as {
      catch: (exception: unknown, host: ArgumentsHost) => void;
    };
    superCatch = jest.spyOn(base, 'catch').mockImplementation(() => undefined);
  });

  afterEach(() => superCatch.mockRestore());

  /** Exceção com que o BaseExceptionFilter foi chamado. */
  const caughtException = (): unknown =>
    (superCatch.mock.calls as unknown[][])[0][0];

  it('traduz 23505 em 409 com a mensagem da constraint conhecida', () => {
    filter.catch(
      queryError({
        code: '23505',
        constraint: 'uq_allocation_target_user_class',
      }),
      host,
    );

    const thrown = caughtException() as ConflictException;
    expect(thrown).toBeInstanceOf(ConflictException);
    expect(thrown.getStatus()).toBe(409);
    expect(thrown.message).toBe(
      'Já existe uma meta de alocação para essa classe de ativo',
    );
  });

  it('constraint desconhecida ainda vira 409, com mensagem genérica', () => {
    filter.catch(
      queryError({ code: '23505', constraint: 'uq_criada_no_futuro' }),
      host,
    );

    const thrown = caughtException() as ConflictException;
    expect(thrown).toBeInstanceOf(ConflictException);
    expect(thrown.message).toBe('Já existe um registro com esses dados');
  });

  it('não vaza os valores da linha (o detail do Postgres) na resposta', () => {
    filter.catch(
      queryError({
        code: '23505',
        constraint: 'uq_custodians_user_name',
        detail: 'Key (userId, name)=(2dc256e2, Banco Secreto) already exists.',
      }),
      host,
    );

    const thrown = caughtException() as ConflictException;
    expect(thrown.message).not.toContain('Banco Secreto');
    expect(thrown.message).not.toContain('2dc256e2');
  });

  it('erro de banco que não é unique segue como está (não vira 4xx)', () => {
    const original = queryError({ code: '23503' }); // foreign_key_violation

    filter.catch(original, host);

    expect(caughtException()).toBe(original);
  });

  it('erro sem driverError não é interpretado como unique', () => {
    const original = new QueryFailedError('SELECT 1', [], new Error('boom'));

    filter.catch(original, host);

    expect(caughtException()).toBe(original);
  });
});
