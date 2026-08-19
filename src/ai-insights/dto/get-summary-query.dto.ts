import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

/**
 * Gerar o texto do LLM é a operação cara do endpoint (token pago + 0,8 a
 * 1,5s de latência). O default é NÃO gerar: esquecer o parâmetro cai no
 * caminho barato, nunca no caro — mesma escolha do SWAGGER_ENABLED, onde a
 * omissão fecha em vez de abrir.
 *
 * Só a string exata 'true' liga. '1'/'yes'/'TRUE' são recusados com 400 em
 * vez de silenciosamente ligados: parâmetro que gasta dinheiro não deve ter
 * coerção generosa, senão um typo do front vira custo invisível.
 */
export class GetSummaryQueryDto {
  @ApiPropertyOptional({
    enum: ['true', 'false'],
    default: 'false',
    description:
      'Gera o texto interpretativo via LLM. Default false — sem ele a ' +
      'resposta não traz a chave "insight" e nenhum token é gasto.',
  })
  @IsOptional()
  @IsIn(['true', 'false'], {
    message: 'includeInsight aceita apenas as strings "true" ou "false"',
  })
  includeInsight?: 'true' | 'false';

  get shouldIncludeInsight(): boolean {
    return this.includeInsight === 'true';
  }
}
