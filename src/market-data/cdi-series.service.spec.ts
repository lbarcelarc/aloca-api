import { ServiceUnavailableException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { FindOperator, Repository } from 'typeorm';
import { CdiSeriesService } from './cdi-series.service';
import { IndexRate, MarketIndexType } from './entities/index-rate.entity';
import { IndexRateCoverage } from './entities/index-rate-coverage.entity';
import { BcbSgsClient } from './bcb-sgs.client';
import { DailyRate } from './market-data.types';
import { cdiFixture } from './cdi-series.fixture';

/**
 * Repositório em memória que APLICA o `Between` recebido.
 *
 * Um fake que devolvesse as linhas prontas ignoraria o `where` e passaria
 * igual com o intervalo errado — mesma armadilha registrada no
 * `ledgerChangeWarning` do snapshot, em que um mock que ignorava o
 * operador fazia `MoreThan` e `MoreThanOrEqual` parecerem equivalentes.
 */
interface RateRow {
  indexType: MarketIndexType;
  referenceDate: string;
  dailyRate: Decimal;
}

interface FindArgs {
  where: { referenceDate: FindOperator<string> };
}

function fakeRatesRepo(seed: DailyRate[] = []) {
  const rows: RateRow[] = seed.map((rate) => ({
    indexType: MarketIndexType.CDI,
    referenceDate: rate.referenceDate,
    dailyRate: rate.dailyRate,
  }));

  return {
    rows,
    find: jest.fn(({ where }: FindArgs) => {
      const [from, to] = where.referenceDate.value as unknown as [
        string,
        string,
      ];
      return Promise.resolve(
        rows
          .filter((r) => r.referenceDate >= from && r.referenceDate <= to)
          .sort((a, b) => a.referenceDate.localeCompare(b.referenceDate)),
      );
    }),
    upsert: jest.fn((chunk: RateRow[]) => {
      for (const row of chunk) {
        const existing = rows.find(
          (r) => r.referenceDate === row.referenceDate,
        );
        if (existing) existing.dailyRate = row.dailyRate;
        else rows.push(row);
      }
      return Promise.resolve({});
    }),
  };
}

function fakeCoverageRepo(seed?: Partial<IndexRateCoverage>) {
  let row = seed ? ({ ...seed } as IndexRateCoverage) : null;
  return {
    get current() {
      return row;
    },
    findOne: jest.fn(() => Promise.resolve(row)),

    /**
     * SEM `create`/`save`: o service grava a cobertura por `upsert`, e um
     * fake que ainda oferecesse os dois deixaria uma volta silenciosa ao
     * `save(create(...))` — o ler-depois-gravar que produz 409 com a
     * tabela fria — passar em todos os testes. Faltando, a volta estoura.
     *
     * O alvo do conflito é CONFERIDO, não aceito: um fake que trocasse a
     * linha qualquer que fosse a chave passaria igual com a chave errada,
     * que é a família de teste vazio que este projeto já catalogou cinco
     * vezes. `indexType` é a PK da tabela.
     */
    upsert: jest.fn(
      (value: IndexRateCoverage, conflictPaths: string[]): Promise<unknown> => {
        if (conflictPaths.length !== 1 || conflictPaths[0] !== 'indexType') {
          throw new Error(
            `upsert de cobertura precisa entrar em conflito pela PK ` +
              `('indexType'), e veio [${conflictPaths.join(', ')}]`,
          );
        }
        row = { ...value };
        return Promise.resolve({ identifiers: [], generatedMaps: [], raw: [] });
      },
    ),
  };
}

function build(
  rates: ReturnType<typeof fakeRatesRepo>,
  coverage: ReturnType<typeof fakeCoverageRepo>,
  fetched: DailyRate[] | Error,
) {
  const client = new BcbSgsClient();
  const fetchSpy = jest
    .spyOn(client, 'fetchDailySeries')
    .mockImplementation(() =>
      fetched instanceof Error
        ? Promise.reject(fetched)
        : Promise.resolve(fetched),
    );

  const service = new CdiSeriesService(
    rates as unknown as Repository<IndexRate>,
    coverage as unknown as Repository<IndexRateCoverage>,
    client,
  );

  return { service, fetchSpy };
}

const WEEK = cdiFixture('2026-08-17', 5); // segunda 17 a sexta 21

describe('CdiSeriesService', () => {
  it('preenche na leitura: busca o que falta, grava e devolve o intervalo', async () => {
    const rates = fakeRatesRepo();
    const coverage = fakeCoverageRepo();
    const { service, fetchSpy } = build(rates, coverage, WEEK);

    const window = await service.window('2026-08-17', '2026-08-21');

    expect(fetchSpy).toHaveBeenCalledWith(12, '2026-08-17', '2026-08-21');
    expect(rates.rows).toHaveLength(5);
    expect(window.rates).toHaveLength(5);
    expect(window.coverage.complete).toBe(true);
    expect(window.coverage.coveredThrough).toBe('2026-08-21');
    expect(window.coverage.businessDays).toBe(5);
  });

  it('não busca de novo o que já está coberto', async () => {
    const rates = fakeRatesRepo(WEEK);
    const coverage = fakeCoverageRepo({
      indexType: MarketIndexType.CDI,
      coveredFrom: '2026-08-17',
      coveredThrough: '2026-08-21',
      fetchedAt: new Date(),
    });
    const { service, fetchSpy } = build(rates, coverage, WEEK);

    const window = await service.window('2026-08-17', '2026-08-21');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(window.rates).toHaveLength(5);
  });

  it('busca a UNIÃO contígua ao estender a janela para trás, nunca só o pedaço', async () => {
    // É o que impede o buraco: buscar só o trecho faltante deixaria um vão
    // entre as duas janelas, e o produtório passaria por cima dele
    // contando MENOS dias úteis do que existiram.
    const rates = fakeRatesRepo(WEEK);
    const coverage = fakeCoverageRepo({
      indexType: MarketIndexType.CDI,
      coveredFrom: '2026-08-17',
      coveredThrough: '2026-08-21',
      fetchedAt: new Date(),
    });
    const { service, fetchSpy } = build(
      rates,
      coverage,
      cdiFixture('2026-03-02', 125),
    );

    await service.window('2026-03-02', '2026-08-21');

    expect(fetchSpy).toHaveBeenCalledWith(12, '2026-03-02', '2026-08-21');
    expect(coverage.current!.coveredFrom).toBe('2026-03-02');
  });

  it('sexta cobrindo até domingo é COMPLETO e não gera nova busca', async () => {
    const rates = fakeRatesRepo(WEEK);
    const coverage = fakeCoverageRepo({
      indexType: MarketIndexType.CDI,
      coveredFrom: '2026-08-17',
      coveredThrough: '2026-08-21',
      fetchedAt: new Date(Date.now() - 10 * 60 * 60 * 1000),
    });
    const { service, fetchSpy } = build(rates, coverage, WEEK);

    const window = await service.window('2026-08-17', '2026-08-23');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(window.coverage.complete).toBe(true);
  });

  it('fonte fora do ar com histórico local: segue com o que tem e DECLARA', async () => {
    const rates = fakeRatesRepo(WEEK);
    const coverage = fakeCoverageRepo({
      indexType: MarketIndexType.CDI,
      coveredFrom: '2026-08-17',
      coveredThrough: '2026-08-21',
      fetchedAt: new Date(Date.now() - 10 * 60 * 60 * 1000),
    });
    const { service } = build(rates, coverage, new Error('timeout'));

    const window = await service.window('2026-08-17', '2026-08-25');

    expect(window.rates).toHaveLength(5);
    expect(window.coverage.complete).toBe(false);
    expect(window.coverage.coveredThrough).toBe('2026-08-21');
    // Nada foi extrapolado: o dia 24 e o 25 não viraram taxa nenhuma.
    expect(window.coverage.note).toContain('NÃO foram estimados nem zerados');
  });

  it('sem série nenhuma e fonte fora do ar: 503, nunca rendimento zero', async () => {
    const rates = fakeRatesRepo();
    const coverage = fakeCoverageRepo();
    const { service } = build(rates, coverage, new Error('ECONNREFUSED'));

    await expect(service.window('2026-08-17', '2026-08-21')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('intervalo sem nenhum dia útil não é falta de dado', async () => {
    // Aplicou na sexta, resgatou na segunda: o intervalo semiaberto pega
    // sábado e domingo. Zero dias úteis, cobertura COMPLETA — o oposto de
    // "a série não alcança".
    const rates = fakeRatesRepo(WEEK);
    const coverage = fakeCoverageRepo({
      indexType: MarketIndexType.CDI,
      coveredFrom: '2026-08-17',
      coveredThrough: '2026-08-21',
      fetchedAt: new Date(),
    });
    const { service, fetchSpy } = build(rates, coverage, WEEK);

    const window = await service.window('2026-08-22', '2026-08-23');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(window.rates).toHaveLength(0);
    expect(window.coverage.complete).toBe(true);
    expect(window.coverage.businessDays).toBe(0);
  });

  it('a ponta não é rebuscada dentro do TTL, e a cobertura segue honesta', async () => {
    // A taxa de hoje nunca está publicada: sem TTL, toda leitura de
    // dashboard bateria no Banco Central para descobrir o mesmo.
    const rates = fakeRatesRepo(WEEK);
    const coverage = fakeCoverageRepo({
      indexType: MarketIndexType.CDI,
      coveredFrom: '2026-08-17',
      coveredThrough: '2026-08-21',
      fetchedAt: new Date(Date.now() - 5 * 60 * 1000),
    });
    const { service, fetchSpy } = build(rates, coverage, WEEK);

    const window = await service.window('2026-08-17', '2026-08-25');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(window.coverage.complete).toBe(false);
  });

  it('grava a cobertura no último dia PUBLICADO, não no último pedido', async () => {
    // Pedir até o dia 25 e receber até o 21 não torna o 24 coberto: torna
    // o 24 ainda não publicado. Gravar o dia pedido faria a próxima
    // leitura acreditar que já tem o que nunca chegou.
    const rates = fakeRatesRepo();
    const coverage = fakeCoverageRepo();
    const { service } = build(rates, coverage, WEEK);

    await service.window('2026-08-17', '2026-08-25');

    expect(coverage.current!.coveredThrough).toBe('2026-08-21');
  });

  it('devolve as taxas ordenadas e sem passar do dia coberto', async () => {
    const rates = fakeRatesRepo(WEEK);
    const coverage = fakeCoverageRepo({
      indexType: MarketIndexType.CDI,
      coveredFrom: '2026-08-17',
      coveredThrough: '2026-08-19',
      fetchedAt: new Date(),
    });
    const { service } = build(rates, coverage, []);

    const window = await service.window('2026-08-17', '2026-08-19');

    expect(window.rates.map((r) => r.referenceDate)).toEqual([
      '2026-08-17',
      '2026-08-18',
      '2026-08-19',
    ]);
    expect(window.rates[0].dailyRate).toBeInstanceOf(Decimal);
  });
});
