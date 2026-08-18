import { Logger } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/** Origens liberadas quando CORS_ORIGIN não está definida (só desenvolvimento). */
export const DEFAULT_DEV_ORIGINS = [
  'http://localhost:4200',
  'http://127.0.0.1:4200',
];

/**
 * Monta a política de CORS a partir de `CORS_ORIGIN` (lista separada por
 * vírgula, ex: "https://aloca.vercel.app,https://www.aloca.app").
 *
 * Regras:
 *
 * - Origem `*` junto com `credentials: true` é proibido — o navegador recusa
 *   a combinação, e ela significaria "qualquer site pode chamar esta API com
 *   as credenciais do usuário". Aqui a lista é sempre explícita.
 * - Sem CORS_ORIGIN em produção, nenhuma origem cross-site é liberada
 *   (`origin: false`). Preferimos o front quebrar com erro claro de CORS a
 *   abrir a API para qualquer origem por esquecimento de variável.
 * - Sem CORS_ORIGIN fora de produção, libera o localhost do Angular, para o
 *   desenvolvimento local não exigir configuração.
 *
 * Nada disso protege a API sozinho: CORS é regra de navegador, e a proteção
 * real continua sendo o JWT. Serve para o front legítimo funcionar e para um
 * site de terceiros não conseguir usar o navegador do usuário como ponte.
 */
export function buildCorsOptions(
  rawOrigins: string | undefined,
  nodeEnv: string | undefined,
  logger: Pick<Logger, 'warn'> = new Logger('Cors'),
): CorsOptions {
  const origins = parseOrigins(rawOrigins);
  const isProduction = nodeEnv === 'production';

  if (origins.length === 0) {
    if (isProduction) {
      logger.warn(
        'CORS_ORIGIN não definida: nenhuma origem cross-site será aceita. ' +
          'Defina o domínio do front-end (ex: https://aloca.vercel.app).',
      );
      return { origin: false, credentials: false };
    }
    return withDefaults(DEFAULT_DEV_ORIGINS);
  }

  return withDefaults(origins);
}

export function parseOrigins(rawOrigins: string | undefined): string[] {
  return (rawOrigins ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== '*');
}

function withDefaults(origin: string[]): CorsOptions {
  return {
    origin,
    // Seguro porque a lista de origens é explícita, nunca '*'. Hoje a API é
    // Bearer puro, mas isso deixa a porta aberta para refresh via cookie.
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 86400,
  };
}
