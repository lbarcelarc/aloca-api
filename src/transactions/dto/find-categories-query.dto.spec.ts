import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { FindCategoriesQueryDto } from './find-categories-query.dto';

/**
 * O default protege um invariante de produto: o formulário de lançamento
 * chama sem parâmetro e não pode enxergar categoria arquivada.
 */
describe('FindCategoriesQueryDto', () => {
  const parse = (query: Record<string, unknown>) => {
    const dto = plainToInstance(FindCategoriesQueryDto, query);
    return { dto, errors: validateSync(dto) };
  };

  it('sem o parâmetro: só ativas', () => {
    const { dto, errors } = parse({});

    expect(errors).toHaveLength(0);
    expect(dto.shouldIncludeArchived).toBe(false);
  });

  it("'true' inclui as arquivadas", () => {
    const { dto, errors } = parse({ includeArchived: 'true' });

    expect(errors).toHaveLength(0);
    expect(dto.shouldIncludeArchived).toBe(true);
  });

  it.each(['1', 'yes', 'TRUE', ''])(
    'recusa %p em vez de incluir por coerção',
    (value) => {
      expect(parse({ includeArchived: value }).errors).toHaveLength(1);
    },
  );
});
