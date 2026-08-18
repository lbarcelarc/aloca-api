/**
 * SSL da conexão com o Neon, em um lugar só — a aplicação (typeorm.config) e
 * o CLI de migration (data-source) precisam concordar, e antes cada um tinha
 * sua cópia.
 *
 * O Neon exige TLS (`sslmode=require` na connection string), e a verificação
 * do certificado fica LIGADA: testado contra o endpoint real, a cadeia do
 * Neon valida contra o CA store do Node, sem certificado extra e sem nada do
 * ambiente local. `rejectUnauthorized: false`, como estava antes, aceitaria
 * qualquer certificado — inclusive o de alguém no meio do caminho.
 *
 * `DATABASE_SSL_REJECT_UNAUTHORIZED=false` existe como escotilha para o dia
 * em que o provedor mudar a cadeia e a conexão passar a falhar: dá para
 * destravar por variável de ambiente, sem redeploy de código. Usar só nesse
 * caso, e por pouco tempo.
 */
export function postgresSslOptions(env: NodeJS.ProcessEnv = process.env): {
  rejectUnauthorized: boolean;
} {
  return {
    rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
  };
}
