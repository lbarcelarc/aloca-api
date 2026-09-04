import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { postgresSslOptions } from './postgres-ssl';

export const typeOrmConfig = (config: ConfigService): TypeOrmModuleOptions => ({
  type: 'postgres',
  // getOrThrow: sem DATABASE_URL o serviço deve morrer no boot com a causa
  // explícita, e não tentar conectar num default e falhar de forma obscura.
  url: config.getOrThrow<string>('DATABASE_URL'),
  ssl: postgresSslOptions(
    process.env,
    config.getOrThrow<string>('DATABASE_URL'),
  ),
  synchronize: false,
  autoLoadEntities: true,
  logging: config.get<string>('NODE_ENV') !== 'production',

  // Repassado ao pool do `node-postgres`. O default de
  // `connectionTimeoutMillis` é 0, que significa ESPERAR PARA SEMPRE: um
  // Neon lento, hibernado ou inalcançável não devolvia erro nenhum — a
  // requisição ficava pendurada, o cliente sem resposta e sem causa, e a
  // conexão ocupando um slot do pool enquanto isso. Falhar em 10s com a
  // causa é melhor que não falhar nunca.
  //
  // 10s, e não menos, porque o Neon HIBERNA no plano gratuito: a primeira
  // conexão depois da ociosidade acorda o compute, e um teto curto
  // transformaria o despertar normal em erro. O número precisa caber o
  // cold start do banco sem caber o banco fora do ar.
  extra: {
    connectionTimeoutMillis: 10_000,
  },
});
