import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { DecimalSerializerInterceptor } from './common/serialization/decimal-serializer.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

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

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
