import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { GetSummaryQueryDto } from './get-summary-query.dto';

/**
 * O parâmetro é o que separa a resposta barata da cara, então a regra
 * "só a string 'true' liga" precisa de teste — coerção generosa aqui vira
 * token gasto sem ninguém pedir.
 */
describe('GetSummaryQueryDto', () => {
  const parse = (query: Record<string, unknown>) => {
    const dto = plainToInstance(GetSummaryQueryDto, query);
    return { dto, errors: validateSync(dto) };
  };

  it('sem o parâmetro: não inclui o texto (default barato)', () => {
    const { dto, errors } = parse({});

    expect(errors).toHaveLength(0);
    expect(dto.shouldIncludeInsight).toBe(false);
  });

  it("'true' liga o texto", () => {
    const { dto, errors } = parse({ includeInsight: 'true' });

    expect(errors).toHaveLength(0);
    expect(dto.shouldIncludeInsight).toBe(true);
  });

  it("'false' mantém desligado", () => {
    const { dto, errors } = parse({ includeInsight: 'false' });

    expect(errors).toHaveLength(0);
    expect(dto.shouldIncludeInsight).toBe(false);
  });

  it.each(['1', 'yes', 'TRUE', 'True', ''])(
    'recusa %p em vez de ligar por coerção',
    (value) => {
      const { errors } = parse({ includeInsight: value });

      expect(errors).toHaveLength(1);
    },
  );
});
