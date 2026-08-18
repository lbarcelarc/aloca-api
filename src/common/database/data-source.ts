import 'reflect-metadata';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { postgresSslOptions } from './postgres-ssl';

config();

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL,
  ssl: postgresSslOptions(),
  synchronize: false,
  logging: false,
  entities: [__dirname + '/../../**/entities/*.entity{.ts,.js}'],
  migrations: [__dirname + '/migrations/*{.ts,.js}'],
});
