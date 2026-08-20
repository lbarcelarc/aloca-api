import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

/**
 * Default false: quem chama sem parâmetro é o formulário de lançamento, e
 * ele NUNCA pode oferecer categoria arquivada. A tela de categorias, que
 * precisa vê-las para desarquivar, pede explicitamente.
 *
 * Só a string exata 'true' liga, mesma regra de `includeInsight` — o
 * default protege um invariante de produto, então não pode depender de
 * coerção generosa de '1'/'yes'.
 */
export class FindCategoriesQueryDto {
  @ApiPropertyOptional({
    enum: ['true', 'false'],
    default: 'false',
    description:
      'Inclui as categorias arquivadas na listagem. Sem ele, só as ativas.',
  })
  @IsOptional()
  @IsIn(['true', 'false'], {
    message: 'includeArchived aceita apenas as strings "true" ou "false"',
  })
  includeArchived?: 'true' | 'false';

  get shouldIncludeArchived(): boolean {
    return this.includeArchived === 'true';
  }
}
