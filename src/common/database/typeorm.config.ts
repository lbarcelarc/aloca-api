import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions } from '@nestjs/typeorm';

export const typeOrmConfig = (config: ConfigService): TypeOrmModuleOptions => ({
  type: 'postgres',
  url: config.get<string>('DATABASE_URL'),
  ssl: { rejectUnauthorized: false },
  synchronize: false,
  autoLoadEntities: true,
  logging: config.get<string>('NODE_ENV') !== 'production',
});
