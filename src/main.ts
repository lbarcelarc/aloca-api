import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { buildCorsOptions } from './common/config/cors.config';
import { isSwaggerEnabled } from './common/config/swagger.config';
import { DecimalSerializerInterceptor } from './common/serialization/decimal-serializer.interceptor';
import { UniqueViolationFilter } from './common/database/unique-violation.filter';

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

  // Rede de segurança para violação de unique: sem ela, constraint do banco
  // vira 500 genérico e o cliente não sabe o que colidiu. Precisa do
  // HttpAdapterHost porque estende BaseExceptionFilter, que delega ao
  // tratamento padrão do Nest tudo que não é 23505.
  app.useGlobalFilters(
    new UniqueViolationFilter(app.get(HttpAdapterHost).httpAdapter),
  );

  // Default FECHADO em produção: expor a documentação exige
  // SWAGGER_ENABLED=true, um ato deliberado de configuração. Ver
  // swagger.config.ts.
  if (isSwaggerEnabled(process.env.SWAGGER_ENABLED, process.env.NODE_ENV)) {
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

    if (process.env.NODE_ENV === 'production') {
      // Lembrete a cada boot: é medida temporária, até o front-end cobrir o
      // cadastro de dados. Apagar SWAGGER_ENABLED fecha de volta.
      new Logger('Bootstrap').warn(
        'Swagger exposto em /api/docs num ambiente de produção ' +
          '(SWAGGER_ENABLED=true). Medida temporária para cadastro de dados ' +
          'sem front-end — remova a variável quando o aloca-web assumir isso.',
      );
    }
  }

  // PORT é injetada pelo Render; 3000 é só o default de desenvolvimento.
  // O host '0.0.0.0' é obrigatório em container: ligado só no loopback, o
  // serviço responderia dentro do container e o roteador do Render veria a
  // porta fechada. O default do Express já faz isso, mas aqui é explícito
  // porque deploy não deve depender de default implícito.
  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
void bootstrap();
