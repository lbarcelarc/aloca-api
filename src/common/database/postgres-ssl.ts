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
 *
 * BANCO LOCAL É A ÚNICA EXCEÇÃO, e ela não afrouxa nada do que importa: um
 * Postgres em `localhost` não fala TLS por default, e não há rede entre o
 * cliente e ele para alguém se pôr no meio. Sem esta exceção, o banco de
 * teste dos specs de constraint (ver `transaction-constraints.spec.ts`) não
 * conseguiria nem receber as migrations — a conexão morre com "The server
 * does not support SSL connections". O comportamento contra o Neon, que é
 * host remoto, é exatamente o de antes.
 */
export function postgresSslOptions(
  env: NodeJS.ProcessEnv = process.env,
  url = env.DATABASE_URL,
): { rejectUnauthorized: boolean } | false {
  if (isLocalHost(url)) return false;

  return {
    rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
  };
}

/**
 * Só `localhost` e os loopbacks literais. Nada de heurística com "dev" ou
 * "test" no nome do host: o que decide é o pacote não sair da máquina.
 */
function isLocalHost(url?: string): boolean {
  if (!url) return false;
  try {
    const { hostname } = new URL(url);
    return (
      hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
    );
  } catch {
    // URL ilegível não é motivo para desligar TLS.
    return false;
  }
}
