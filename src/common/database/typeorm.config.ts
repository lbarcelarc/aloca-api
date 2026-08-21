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
});
