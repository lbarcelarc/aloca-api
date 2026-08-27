/**
 * Aponta a aplicação para o banco de TESTE, e precisa rodar ANTES de
 * `app.module` ser importado.
 *
 * O `ConfigModule.forRoot()` carrega o `.env` no momento em que o módulo é
 * avaliado, e o dotenv NÃO sobrescreve variável já definida. Definir
 * `DATABASE_URL` aqui, num import que vem primeiro, é o que impede o spec
 * de isolamento de subir contra o Neon de produção — que é o banco para o
 * qual o `.env` deste projeto aponta.
 *
 * A ORDEM DOS IMPORTS É A GARANTIA, e por isso ela não fica sozinha: o
 * spec confere em tempo de execução que a `DataSource` que subiu é a de
 * teste, e aborta antes de escrever qualquer linha se não for.
 */
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.JWT_ACCESS_SECRET ??= 'test-access-secret';
  process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret';
  process.env.JWT_ACCESS_EXPIRES_IN ??= '15m';
  process.env.JWT_REFRESH_EXPIRES_IN ??= '7d';
  // 'production' aqui é só para desligar o `logging` do TypeORM, que
  // despejaria toda query no output do teste e esconderia a falha no meio.
  // O que mais depende de NODE_ENV é o CORS (irrelevante no supertest, que
  // não manda Origin) e o Swagger (que este spec não abre).
  process.env.NODE_ENV ??= 'production';
}
