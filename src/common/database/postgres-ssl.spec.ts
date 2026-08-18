import { postgresSslOptions } from './postgres-ssl';

describe('postgresSslOptions', () => {
  it('verifica o certificado por padrão', () => {
    expect(postgresSslOptions({})).toEqual({ rejectUnauthorized: true });
  });

  it('só desliga a verificação com a escotilha explícita', () => {
    expect(
      postgresSslOptions({ DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' }),
    ).toEqual({ rejectUnauthorized: false });

    // Qualquer outro valor mantém a verificação ligada — inclusive "0" e
    // "no", para não desligar segurança por engano de digitação.
    for (const valor of ['0', 'no', 'FALSE', '']) {
      expect(
        postgresSslOptions({ DATABASE_SSL_REJECT_UNAUTHORIZED: valor }),
      ).toEqual({ rejectUnauthorized: true });
    }
  });
});
