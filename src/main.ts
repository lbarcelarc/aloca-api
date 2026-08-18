import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { buildCorsOptions } from './common/config/cors.config';
import { DecimalSerializerInterceptor } from './common/serialization/decimal-serializer.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Origens vêm de CORS_ORIGIN (lista separada por vírgula). Nunca '*' com
  // credenciais — ver o docblock de buildCorsOptions.
  app.enableCors(
    buildCorsOptions(process.env.CORS_ORIGIN, process.env.NODE_ENV),
  );

  // Toda resposta sai com escala fixa (dinheiro 2, quantidade/preço 8, taxa
  // 4) — ver o docblock do interceptor, inclusive a ressalva sobre DEFAULT
  // e trigger no banco.
  app.useGlobalInterceptors(
    new DecimalSerializerInterceptor(app.get(DataSource)),
  );

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('Aloca API')
    .setDescription(
      'Backend de gestão financeira pessoal — fluxo de caixa, carteira de ' +
        'investimentos e apuração de IR conforme regras da Receita Federal.',
    )
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'Cole aqui o accessToken retornado por POST /auth/login ou /auth/register.',
      },
      'access-token',
    )
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  // PORT é injetada pelo Render; 3000 é só o default de desenvolvimento.
  // O host '0.0.0.0' é obrigatório em container: ligado só no loopback, o
  // serviço responderia dentro do container e o roteador do Render veria a
  // porta fechada. O default do Express já faz isso, mas aqui é explícito
  // porque deploy não deve depender de default implícito.
  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
void bootstrap();
