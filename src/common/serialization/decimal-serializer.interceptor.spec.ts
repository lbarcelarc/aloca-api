import { StreamableFile } from '@nestjs/common';
import { of, lastValueFrom } from 'rxjs';
import Decimal from 'decimal.js';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { DecimalSerializerInterceptor } from './decimal-serializer.interceptor';
import {
  MONEY_SCALE,
  PRICE_SCALE,
  QUANTITY_SCALE,
  RATE_SCALE,
  ResponseScale,
} from './response-scale.decorator';

class Posicao {
  @ResponseScale(QUANTITY_SCALE)
  quantity: Decimal;

  @ResponseScale(PRICE_SCALE)
  avgPrice: Decimal;

  @ResponseScale(MONEY_SCALE)
  totalCost: Decimal;

  constructor(quantity: string, avgPrice: string, totalCost: string) {
    this.quantity = new Decimal(quantity);
    this.avgPrice = new Decimal(avgPrice);
    this.totalCost = new Decimal(totalCost);
  }
}

/** Simula uma entity: a escala vem do metadata do TypeORM, não de decorator. */
class AplicacaoFake {
  principal = new Decimal('5000');
  contractedRate = new Decimal('12');
  irWithheld = new Decimal('256.6842604132421223');
}

function dataSourceFake(): DataSource {
  const scales: Record<string, number> = {
    principal: MONEY_SCALE,
    contractedRate: RATE_SCALE,
    irWithheld: MONEY_SCALE,
  };
  return {
    hasMetadata: (target: unknown) =>
      (target as { name?: string })?.name === 'AplicacaoFake',
    getMetadata: () => ({
      findColumnWithPropertyName: (property: string) =>
        scales[property] === undefined
          ? undefined
          : { scale: scales[property] },
    }),
  } as unknown as DataSource;
}

async function run(body: unknown, dataSource?: DataSource): Promise<unknown> {
  const interceptor = new DecimalSerializerInterceptor(dataSource);
  const next: CallHandler = { handle: () => of(body) };
  return lastValueFrom(
    interceptor.intercept({} as ExecutionContext, next) as never,
  );
}

describe('DecimalSerializerInterceptor', () => {
  it('usa a escala declarada por @ResponseScale em objeto calculado', async () => {
    const result = await run(
      new Posicao('90', '32.066666666666666667', '2886'),
    );

    expect(result).toEqual({
      quantity: '90.00000000',
      avgPrice: '32.06666667',
      totalCost: '2886.00',
    });
  });

  it('usa a escala da coluna quando o objeto é entity', async () => {
    const result = await run(new AplicacaoFake(), dataSourceFake());

    expect(result).toEqual({
      principal: '5000.00',
      contractedRate: '12.0000',
      // O valor em memória tem mais casas do que a coluna guarda; a resposta
      // sai como a coluna: numeric(18,2).
      irWithheld: '256.68',
    });
  });

  it('cai em 2 casas para Decimal em objeto literal montado por service', async () => {
    const result = await run({ spent: new Decimal('500'), nome: 'Moradia' });

    expect(result).toEqual({ spent: '500.00', nome: 'Moradia' });
  });

  it('percorre arrays e objetos aninhados', async () => {
    const result = await run({
      itens: [
        { valor: new Decimal('1.5') },
        { valor: new Decimal('2'), interno: { outro: new Decimal('3.456') } },
      ],
    });

    expect(result).toEqual({
      itens: [{ valor: '1.50' }, { valor: '2.00', interno: { outro: '3.46' } }],
    });
  });

  it('não toca em string — é o que preserva o CSV do relatório fiscal', async () => {
    const csv =
      'tipo;data;valor\nVENDA;2026-08-20;2700.00\nRESGATE;2026-08-15;6711.23\n';

    await expect(run(csv)).resolves.toBe(csv);
  });

  it('preserva tipos que não carregam Decimal', async () => {
    const date = new Date('2026-08-18T14:32:10.412Z');
    const file = new StreamableFile(Buffer.from('x'));

    const result = (await run({
      date,
      file,
      numero: 3,
      booleano: true,
      nulo: null,
    })) as Record<string, unknown>;

    expect(result.date).toBe(date);
    expect(result.file).toBe(file);
    expect(result).toMatchObject({ numero: 3, booleano: true, nulo: null });
  });

  it('não entra em laço infinito com referência circular', async () => {
    const node: Record<string, unknown> = { valor: new Decimal('10') };
    node.self = node;

    const result = (await run(node)) as Record<string, unknown>;

    expect(result.valor).toBe('10.00');
    expect(result.self).toBe(node);
  });

  it('é idempotente sobre valores que o service já formatou', async () => {
    const result = await run({ totalSold: '2700.00', taxDue: '0.00' });

    expect(result).toEqual({ totalSold: '2700.00', taxDue: '0.00' });
  });
});
