import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

/**
 * Default false, mesma regra de `FindCategoriesQueryDto`: quem chama sem
 * parâmetro é o formulário de lançamento, que nunca pode oferecer conta
 * arquivada. A tela de contas, que precisa vê-las para desarquivar, pede
 * explicitamente. Só a string exata 'true' liga.
 */
export class FindAccountsQueryDto {
  @ApiPropertyOptional({
    enum: ['true', 'false'],
    default: 'false',
    description: 'Inclui as contas arquivadas na listagem.',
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
