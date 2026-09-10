import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import Decimal from 'decimal.js';
import {
  BASIS_LABELS,
  PatrimonySnapshotService,
} from './patrimony-snapshot.service';
import {
  PatrimonyBasis,
  PatrimonySnapshot,
} from './entities/patrimony-snapshot.entity';
import { PatrimonyService } from './patrimony.service';
import { CdiSeriesService } from '../market-data/cdi-series.service';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  PriceHistory,
  PriceHistoryGap,
  PriceHistoryGapReason,
} from '../market-data/price-history.service';
import { FindOperator } from 'typeorm';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  SnapshotPriceSource,
  SnapshotValuation,
} from './entities/patrimony-snapshot.entity';

const AGOSTO = new Date('2026-08-23T12:00:00.000Z');

/**
 * UMA JANELA DE CDI PLAUSÍVEL, gerada por dia útil.
 *
 * ⚠️ **Não é uma lista fixa de taxas de propósito.** Os testes precisam de
 * janelas de meses diferentes, e uma fixture literal ou cobre um mês só ou
 * vira uma tabela que ninguém confere. Gerando por data, a cobertura sai
 * sempre coerente com o intervalo pedido — que é justamente a coisa que a
 * recusa por cobertura testa.
 *
 * `taxaDiaria` de 0,04% dá ~0,84% no mês de 21 dias úteis, que é a ordem de
 * grandeza real do CDI em 2026.
 */
function janelaDeCdi(
  opcoes: { taxaDiaria?: string; coveredThrough?: string | null } = {},
) {
  const taxaDiaria = opcoes.taxaDiaria ?? '0.04';
  return (from: string, through: string) => {
    const coberto =
      opcoes.coveredThrough === undefined ? through : opcoes.coveredThrough;
    const rates: { referenceDate: string; dailyRate: Decimal }[] = [];
    const limite = coberto === null ? from : coberto;
    for (
      let dia = new Date(`${from}T12:00:00Z`);
      dia.toISOString().slice(0, 10) <= (limite < through ? limite : through);
      dia.setUTCDate(dia.getUTCDate() + 1)
    ) {
      const iso = dia.toISOString().slice(0, 10);
      const semana = dia.getUTCDay();
      if (semana === 0 || semana === 6) continue;
      rates.push({ referenceDate: iso, dailyRate: new Decimal(taxaDiaria) });
    }
    return Promise.resolve({
      rates,
      coverage: {
        indexType: 'CDI',
        from,
        through,
        coveredThrough: coberto,
        complete: coberto !== null && coberto >= through,
        businessDays: rates.length,
        source: 'BCB/SGS 12 (teste)',
        note: 'janela de teste',
      },
    });
  };
}

describe('PatrimonySnapshotService', () => {
  let service: PatrimonySnapshotService;
  let repo: {
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let patrimony: {
    getCostCompositionAt: jest.Mock;
    getMarketCompositionAt: jest.Mock;
    getFirstMovementDate: jest.Mock;
    getNetFlowsByMonth: jest.Mock;
    getDatedFlowsByMonth: jest.Mock;
    getProventoCountsByMonth: jest.Mock;
    loadMarketHistory: jest.Mock;
  };
  let cdi: { window: jest.Mock };

  const userId = 1047;

  /** Uma classe do retorno de composição, com os contadores. */
  const klass = (
    value: string,
    valuation = SnapshotValuation.COST,
    priced = 0,
    atCost = 0,
  ) => ({
    value: new Decimal(value),
    valuation,
    pricedPositions: priced,
    positionsAtCost: atCost,
  });

  const composition = (
    acao: string,
    rendaFixa = '0',
    extra: Partial<{
      acaoClass: ReturnType<typeof klass>;
      rendaFixaClass: ReturnType<typeof klass>;
      oldestPriceAsOf: string | null;
      gaps: PriceHistoryGap[];
    }> = {},
  ) => ({
    byClass: {
      [AssetClass.ACAO]:
        extra.acaoClass ?? klass(acao, SnapshotValuation.COST, 0, 1),
      [AssetClass.BDR]: klass('0'),
      [AssetClass.CRIPTO]: klass('0'),
      [AssetClass.RENDA_FIXA]:
        extra.rendaFixaClass ?? klass(rendaFixa, SnapshotValuation.COST, 0, 0),
    },
    oldestPriceAsOf: extra.oldestPriceAsOf ?? null,
    gaps: extra.gaps ?? [],
  });

  beforeEach(async () => {
    repo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data: unknown) => data),
      save: jest.fn((rows: unknown) => Promise.resolve(rows)),
      remove: jest.fn((rows: unknown) => Promise.resolve(rows)),
    };
    patrimony = {
      getCostCompositionAt: jest.fn().mockResolvedValue(composition('1000')),
      getMarketCompositionAt: jest.fn().mockResolvedValue(composition('1300')),
      getFirstMovementDate: jest.fn().mockResolvedValue(null),
      getNetFlowsByMonth: jest.fn().mockResolvedValue(new Map()),
      getDatedFlowsByMonth: jest.fn().mockResolvedValue(new Map()),
      getProventoCountsByMonth: jest.fn().mockResolvedValue(new Map()),
      loadMarketHistory: jest.fn().mockResolvedValue({
        history: new PriceHistory(new Map(), []),
        unregisteredSplits: [],
      }),
    };
    cdi = { window: jest.fn(janelaDeCdi()) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PatrimonySnapshotService,
        { provide: getRepositoryToken(PatrimonySnapshot), useValue: repo },
        { provide: PatrimonyService, useValue: patrimony },
        { provide: CdiSeriesService, useValue: cdi },
      ],
    }).compile();

    service = moduleRef.get(PatrimonySnapshotService);
  });

  describe('data de corte', () => {
    it('calcula com corte no ÚLTIMO dia do mês, não na data de hoje', async () => {
      await service.capture(userId, { month: '2026-07' }, AGOSTO);

      // Se capturasse "agora", rodar o disparo no dia 23 de agosto
      // gravaria julho com as compras de agosto dentro.
      expect(patrimony.getCostCompositionAt).toHaveBeenCalledWith(
        userId,
        '2026-07-31',
      );
    });

    it('sem mês informado, usa o último mês FECHADO', async () => {
      const result = await service.capture(userId, {}, AGOSTO);

      expect(result.snapshot.referenceMonth).toBe('2026-07-01');
      expect(result.snapshot.cutoffDate).toBe('2026-07-31');
    });

    it('recusa o mês corrente, que ainda muda', async () => {
      await expect(
        service.capture(userId, { month: '2026-08' }, AGOSTO),
      ).rejects.toThrow(/ainda não fechou/);
    });
  });

  describe('as quatro classes, zeros inclusive', () => {
    it('grava linha zerada para a classe sem posição', async () => {
      patrimony.getCostCompositionAt.mockResolvedValue(composition('1000'));

      const result = await service.capture(
        userId,
        { month: '2026-07' },
        AGOSTO,
      );

      // Ausência de linha viraria lacuna interpolada no gráfico, escondendo
      // justamente a queda que se quer ver.
      expect(result.snapshot.byClass).toHaveLength(4);
      const cripto = result.snapshot.byClass.find(
        (c) => c.assetClass === AssetClass.CRIPTO,
      );
      expect(cripto?.value.toFixed(2)).toBe('0.00');
      expect(result.snapshot.total.toFixed(2)).toBe('1000.00');
    });
  });

  describe('o rótulo viaja com o dado', () => {
    it('todo ponto diz o que responde E o que não responde', async () => {
      const result = await service.capture(
        userId,
        { month: '2026-07' },
        AGOSTO,
      );

      expect(result.snapshot.answers).toContain('aportei');
      // Snapshot a custo NÃO responde "quanto rendeu", e o payload
      // precisa dizer isso para que o gráfico não seja rotulado errado.
      expect(result.snapshot.doesNotAnswer).toContain('rendeu');
      expect(result.snapshot.basis).toBe(PatrimonyBasis.COST);
    });
  });

  describe('basis MARKET reconstruído', () => {
    it('usa a composição A MERCADO com o histórico baixado, não a de custo', async () => {
      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      // Usar a composição de CUSTO numa linha marcada como MARKET
      // gravaria um número que contradiz o próprio rótulo.
      expect(patrimony.getMarketCompositionAt).toHaveBeenCalledWith(
        userId,
        '2026-07-31',
        expect.any(PriceHistory),
      );
      expect(patrimony.getCostCompositionAt).not.toHaveBeenCalled();
      expect(result.snapshot.basis).toBe(PatrimonyBasis.MARKET);
    });

    it('ACEITA mês antigo: o preço vem do fechamento dele, não de hoje', async () => {
      // A recusa antiga existia porque o único preço acessível era o de
      // HOJE. Com o fechamento histórico, março é reconstruído com o preço
      // de março — a razão da recusa deixou de valer.
      const result = await service.capture(
        userId,
        { month: '2026-03', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      expect(patrimony.getMarketCompositionAt).toHaveBeenCalledWith(
        userId,
        '2026-03-31',
        expect.any(PriceHistory),
      );
      expect(result.snapshot.referenceMonth).toBe('2026-03-01');
    });

    it('ACEITA backfill, e baixa o histórico UMA vez para a série inteira', async () => {
      patrimony.getFirstMovementDate.mockResolvedValue('2026-05-10');

      const result = await service.backfill(
        userId,
        PatrimonyBasis.MARKET,
        AGOSTO,
      );

      expect(result.monthsCaptured).toBe(3); // 05, 06 e 07
      // Uma consulta por (papel × mês) contra um provedor não oficial é a
      // forma mais rápida de ser bloqueado.
      expect(patrimony.loadMarketHistory).toHaveBeenCalledTimes(1);
    });

    it('RECUSA a série inteira quando falta evento corporativo, nomeando ticker, data e razão', async () => {
      patrimony.loadMarketHistory.mockResolvedValue({
        history: new PriceHistory(new Map(), []),
        unregisteredSplits: [
          { ticker: 'WEGE3', date: '2021-04-28', ratio: '1:2' },
        ],
      });
      patrimony.getFirstMovementDate.mockResolvedValue('2026-05-10');

      await expect(
        service.backfill(userId, PatrimonyBasis.MARKET, AGOSTO),
      ).rejects.toThrow(/WEGE3 em 28\/04\/2021 \(1:2\)/);

      // Cada ponto é a soma de todos os papéis: um ticker defasado erra
      // TODOS os pontos. Recusar só o papel daria série completa e errada.
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('a recusa acontece ANTES de escrever, mesmo capturando um mês só', async () => {
      patrimony.loadMarketHistory.mockResolvedValue({
        history: new PriceHistory(new Map(), []),
        unregisteredSplits: [
          { ticker: 'MGLU3', date: '2024-05-27', ratio: '10:1' },
        ],
      });

      await expect(
        service.capture(
          userId,
          { month: '2026-07', basis: PatrimonyBasis.MARKET },
          AGOSTO,
        ),
      ).rejects.toThrow(/MGLU3 em 27\/05\/2024 \(10:1\)/);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('grupamento também recusa — aqui o provedor DECLARA o evento', async () => {
      // Na suspeita por razão de preço o grupamento ficou de fora por
      // falso positivo (papel que dobrou dá o mesmo número). Aqui não há
      // inferência nenhuma.
      patrimony.loadMarketHistory.mockResolvedValue({
        history: new PriceHistory(new Map(), []),
        unregisteredSplits: [
          { ticker: 'MGLU3', date: '2024-05-27', ratio: '10:1' },
        ],
      });

      await expect(
        service.capture(
          userId,
          { month: '2026-07', basis: PatrimonyBasis.MARKET },
          AGOSTO,
        ),
      ).rejects.toThrow(/evento(s)? corporativo(s)?/);
    });

    it('RECONSTRUÍDO VENCE CAPTURADO, com previousTotal, nunca em silêncio', async () => {
      // O ponto gravado antes era uma captura a preço de OUTRO dia; o
      // novo é o fechamento do próprio mês. Regravar é trocar número pior
      // por melhor — mas o valor mudou, e a resposta precisa dizer.
      repo.find.mockResolvedValue([
        {
          assetClass: AssetClass.ACAO,
          value: new Decimal('1000'),
          priceSource: SnapshotPriceSource.CAPTURE,
          capturedAt: AGOSTO,
        },
      ]);

      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      expect(result.created).toBe(false);
      expect(result.recalculated).toBe(true);
      expect(result.previousTotal?.toFixed(2)).toBe('1000.00');
      expect(result.snapshot.priceSource).toBe(
        SnapshotPriceSource.HISTORICAL_SERIES,
      );
    });

    it('o papel sem preço no mês sai no payload, com a razão', async () => {
      // Histórico oportunista: papel deslistado ou com ticker trocado some
      // do preço e a posição entra a CUSTO. Sem esta lista, o ponto
      // pareceria inteiramente a mercado.
      patrimony.getMarketCompositionAt.mockResolvedValue(
        composition('1300', '500', {
          gaps: [
            {
              ticker: 'XPTO3',
              reason: PriceHistoryGapReason.NOT_LISTED_YET,
              note: 'XPTO3 ainda não era negociado em 2026-07-31.',
            },
          ],
        }),
      );

      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      expect(result.historyGaps).toEqual([
        expect.objectContaining({
          ticker: 'XPTO3',
          reason: PriceHistoryGapReason.NOT_LISTED_YET,
        }),
      ]);
    });

    it('o rótulo do ponto não promete mais preço de mercado sem provedor', async () => {
      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      expect(result.snapshot.doesNotAnswer).not.toMatch(/não há backfill/);
      expect(result.snapshot.doesNotAnswer).toMatch(/reconstruída/);
    });
  });

  describe('gravar duas vezes', () => {
    const existente = (value: string) =>
      [
        {
          assetClass: AssetClass.ACAO,
          value: new Decimal(value),
          capturedAt: new Date('2026-08-01T03:00:00.000Z'),
        },
        ...[AssetClass.BDR, AssetClass.CRIPTO, AssetClass.RENDA_FIXA].map(
          (assetClass) => ({
            assetClass,
            value: new Decimal(0),
            capturedAt: new Date('2026-08-01T03:00:00.000Z'),
          }),
        ),
      ] as PatrimonySnapshot[];

    it('é inofensivo: não duplica o ponto da série', async () => {
      repo.find.mockResolvedValue(existente('1000'));

      const result = await service.capture(
        userId,
        { month: '2026-07' },
        AGOSTO,
      );

      expect(result.created).toBe(false);
      expect(result.recalculated).toBe(false);
      expect(repo.create).not.toHaveBeenCalled();
      expect(result.snapshot.byClass).toHaveLength(4);
    });

    it('avisa que os meses SEGUINTES ficaram obsoletos', async () => {
      // Uma operação retroativa entra na base de custo de todos os meses
      // seguintes: regravar só o mês alvo conserta um ponto e deixa os
      // posteriores mentindo, com o gráfico desenhando normalmente.
      repo.find
        .mockResolvedValueOnce(existente('1000'))
        .mockResolvedValueOnce([
          { referenceMonth: '2026-08-01' },
          { referenceMonth: '2026-09-01' },
        ] as PatrimonySnapshot[]);
      patrimony.getCostCompositionAt.mockResolvedValue(composition('1800'));

      const result = await service.capture(
        userId,
        { month: '2026-07' },
        AGOSTO,
      );

      expect(result.staleMonthsWarning).toContain('os 2 meses seguintes');
      // A SAÍDA continua dita, em linguagem de quem usa o app: o aviso
      // sai numa tela, ao lado de um botão. Citar a rota aqui mandaria
      // rodar um POST para quem não tem terminal.
      expect(result.staleMonthsWarning).toContain('Reconstrua a série');
      expect(result.staleMonthsWarning).not.toMatch(/POST |\/patrimony/);
    });

    it('RECALCULA o custo quando o ledger daquele mês mudou', async () => {
      // Import retroativo, ou evento corporativo lançado depois: o
      // snapshot é derivado, então tem que seguir o ledger — congelado,
      // ele passaria a discordar do próprio sistema.
      repo.find.mockResolvedValue(existente('1000'));
      patrimony.getCostCompositionAt.mockResolvedValue(composition('1800'));

      const result = await service.capture(
        userId,
        { month: '2026-07' },
        AGOSTO,
      );

      expect(result.recalculated).toBe(true);
      expect(result.previousTotal?.toFixed(2)).toBe('1000.00');
      expect(result.snapshot.total.toFixed(2)).toBe('1800.00');
    });
  });

  describe('backfill', () => {
    it('gera todos os meses fechados desde a primeira movimentação', async () => {
      patrimony.getFirstMovementDate.mockResolvedValue('2026-05-17');

      const result = await service.backfill(
        userId,
        PatrimonyBasis.COST,
        AGOSTO,
      );

      // Maio, junho e julho — agosto não, porque ainda está aberto.
      expect(result.monthsCaptured).toBe(3);
      expect(result.from).toBe('2026-05-01');
      expect(result.to).toBe('2026-07-01');
      expect(patrimony.getCostCompositionAt).toHaveBeenCalledWith(
        userId,
        '2026-05-31',
      );
    });

    it('não inventa série para quem não tem movimentação', async () => {
      patrimony.getFirstMovementDate.mockResolvedValue(null);

      const result = await service.backfill(
        userId,
        PatrimonyBasis.COST,
        AGOSTO,
      );

      expect(result.monthsCaptured).toBe(0);
      expect(result.from).toBeNull();
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('é o que torna o disparo mensal dispensável', async () => {
      // A série a custo é reconstruível pelo ledger: se o cron externo
      // falhar por meses, isto recompõe — e é por isso que o gatilho não
      // precisa ser confiável.
      patrimony.getFirstMovementDate.mockResolvedValue('2026-06-01');
      repo.find.mockResolvedValue([]);

      const result = await service.backfill(
        userId,
        PatrimonyBasis.COST,
        AGOSTO,
      );

      expect(result.snapshots.map((s) => s.referenceMonth)).toEqual([
        '2026-06-01',
        '2026-07-01',
      ]);
    });
  });

  describe('ledgerChangeWarning (mexida no ledger fora do snapshot)', () => {
    /**
     * O `find` aqui APLICA o operador recebido, em vez de devolver linhas
     * prontas. Sem isso o teste não testa o operador: um mock que ignora o
     * `where` passa igual com `MoreThan` e com `MoreThanOrEqual`, e a
     * decisão que este bloco existe para proteger ficaria sem cobertura.
     */
    const findApplyingOperator = (months: string[]) =>
      jest.fn((options: { where: { referenceMonth: unknown } }) => {
        const operator = options.where.referenceMonth as FindOperator<string>;
        const bound = operator.value;
        const keep = months.filter((month) => {
          if (operator.type === 'moreThanOrEqual') return month >= bound;
          if (operator.type === 'moreThan') return month > bound;
          throw new Error(`operador não previsto no fake: ${operator.type}`);
        });
        return Promise.resolve(
          keep.map((referenceMonth) => ({ referenceMonth })),
        );
      });

    it('inclui o mês da PRÓPRIA operação editada, não só os posteriores', async () => {
      // A diferença para o staleMonthsWarning interno: lá o mês alvo acabou
      // de ser regravado e só os seguintes ficaram velhos; aqui nada foi
      // regravado, então março também está velho. Com MoreThan, março sai
      // do resultado e este teste falha — que é o ponto dele.
      repo.find = findApplyingOperator(['2026-03-01', '2026-04-01']);

      const warning = await service.ledgerChangeWarning(1047, '2026-03-01');

      expect(warning).toContain('2 meses gravados');
      expect(warning).toContain('março de 2026');
      expect(warning).toContain('Reconstrua a série');
      expect(warning).not.toMatch(/POST |\/patrimony/);
    });

    it('usa um operador INCLUSIVO no limite, e não o exclusivo', async () => {
      // A asserção direta sobre a fronteira: só existe o snapshot do mês da
      // operação. Com MoreThan o resultado é vazio e não haveria aviso
      // nenhum — o ponto mais óbvio da série ficaria mentindo em silêncio.
      repo.find = findApplyingOperator(['2026-03-01']);

      const warning = await service.ledgerChangeWarning(1047, '2026-03-01');

      expect(warning).toBeDefined();
      expect(warning).toContain('1 mês gravado');
    });

    it('não avisa quando não há snapshot no período', async () => {
      repo.find = findApplyingOperator(['2026-01-01', '2026-02-01']);
      await expect(
        service.ledgerChangeWarning(1047, '2026-03-01'),
      ).resolves.toBeUndefined();
    });
  });

  /**
   * O 409 de MARKET manda "apague a linha antes de capturar de novo", e
   * até esta rota existir não havia como apagar linha nenhuma — texto de
   * usuário prescrevendo ação impossível. Um ponto MARKET errado era
   * permanente.
   */
  describe('remove', () => {
    const linhas = (mes: string, basis: PatrimonyBasis, acao: string) =>
      [
        { assetClass: AssetClass.ACAO, value: new Decimal(acao) },
        { assetClass: AssetClass.BDR, value: new Decimal(0) },
        { assetClass: AssetClass.CRIPTO, value: new Decimal(0) },
        { assetClass: AssetClass.RENDA_FIXA, value: new Decimal('500') },
      ].map((row) => ({
        ...row,
        userId,
        basis,
        referenceMonth: mes,
        capturedAt: AGOSTO,
      }));

    it('devolve o ponto removido — para MARKET é o único registro que resta', async () => {
      repo.find.mockResolvedValue(
        linhas('2026-07-01', PatrimonyBasis.MARKET, '1300'),
      );

      const result = await service.remove(
        userId,
        '2026-07',
        PatrimonyBasis.MARKET,
      );

      // 1300 de ação + 500 de renda fixa. Se a resposta fosse 204, este
      // número sumiria sem deixar rastro nenhum, e ele é irreproduzível.
      expect(result.removed.total.toString()).toBe('1800');
      expect(result.removed.referenceMonth).toBe('2026-07-01');
      expect(result.removed.basis).toBe(PatrimonyBasis.MARKET);
      expect(result.rowsRemoved).toBe(4);
    });

    it('apaga pela entity carregada, nunca por critério', async () => {
      const rows = linhas('2026-07-01', PatrimonyBasis.COST, '1000');
      repo.find.mockResolvedValue(rows);

      await service.remove(userId, '2026-07', PatrimonyBasis.COST);

      // `delete({ id })` por critério não passa pelos hooks de entidade do
      // TypeORM — é a convenção da casa, e ela já esteve furada em dois
      // services.
      expect(repo.remove).toHaveBeenCalledWith(rows);
    });

    it('filtra por userId e basis, e normaliza YYYY-MM para o primeiro dia', async () => {
      repo.find.mockResolvedValue(
        linhas('2026-07-01', PatrimonyBasis.MARKET, '1300'),
      );

      await service.remove(userId, '2026-07', PatrimonyBasis.MARKET);

      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId,
            referenceMonth: '2026-07-01',
            basis: PatrimonyBasis.MARKET,
          },
        }),
      );
    });

    it('404 quando não há ponto, em vez de 204 idempotente', async () => {
      repo.find.mockResolvedValue([]);

      // "Pronto, removido" sobre um mês que nunca teve linha deixaria o
      // ponto errado no lugar com quem pediu achando que resolveu.
      await expect(
        service.remove(userId, '2026-07', PatrimonyBasis.MARKET),
      ).rejects.toThrow(/Não há ponto de julho de 2026 na série a mercado/);
      expect(repo.remove).not.toHaveBeenCalled();
    });

    it('COST é sempre recapturável: é função do ledger', async () => {
      repo.find.mockResolvedValue(
        linhas('2025-02-01', PatrimonyBasis.COST, '1000'),
      );

      const result = await service.remove(
        userId,
        '2025-02',
        PatrimonyBasis.COST,
      );

      expect(result.recapturable).toBe(true);
      expect(result.consequence).toMatch(/reconstruível/);
    });

    it('MARKET do mês recém-fechado ainda é recapturável', async () => {
      repo.find.mockResolvedValue(
        linhas('2026-07-01', PatrimonyBasis.MARKET, '1300'),
      );

      const result = await service.remove(
        userId,
        '2026-07',
        PatrimonyBasis.MARKET,
      );

      expect(result.recapturable).toBe(true);
    });

    it('MARKET de mês antigo volta pelo fechamento histórico, e a resposta diz de quem isso depende', async () => {
      repo.find.mockResolvedValue(
        linhas('2026-05-01', PatrimonyBasis.MARKET, '1300'),
      );

      const result = await service.remove(
        userId,
        '2026-05',
        PatrimonyBasis.MARKET,
      );

      // Deixou de ser perda definitiva quando o preço de uma data passada
      // passou a ser obtível. O que não pode ficar implícito é a
      // DEPENDÊNCIA: COST volta do banco próprio, MARKET volta de um
      // provedor externo que pode não ter mais o papel.
      expect(result.recapturable).toBe(true);
      expect(result.consequence).toMatch(/provedor externo/);
      expect(result.consequence).toMatch(/deslistagem, troca de ticker/);
      expect(repo.remove).toHaveBeenCalled();
    });
  });

  /**
   * (a) e (c): a linha gravada precisa dizer DE QUE o número é feito e de
   * QUE DATA é o preço. Sem isso a série era o único lugar do projeto que
   * apresentava total de patrimônio sem a composição junto.
   */
  describe('composição e procedência do ponto', () => {
    const marketComposition = (
      priced: number,
      atCost: number,
      oldest: string | null = '2026-09-14',
    ) =>
      composition('1300', '500', {
        acaoClass: klass('1300', SnapshotValuation.MISTA, priced, atCost),
        rendaFixaClass: klass('500', SnapshotValuation.MODEL, 1, 0),
        oldestPriceAsOf: oldest,
      });

    it('grava valuation, contadores e priceAsOf na linha', async () => {
      patrimony.getMarketCompositionAt.mockResolvedValue(
        marketComposition(3, 1),
      );

      await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      const saved = repo.save.mock.calls as Record<string, unknown>[][][];
      const acao = saved[0][0].find(
        (row) => row.assetClass === AssetClass.ACAO,
      )!;
      expect(acao).toMatchObject({
        valuation: SnapshotValuation.MISTA,
        pricedPositions: 3,
        positionsAtCost: 1,
        priceAsOf: '2026-09-14',
      });
    });

    it('a linha MARKET declara HISTORICAL_SERIES; a COST vai sem nenhuma', async () => {
      // Toda linha MARKET nova nasce reconstruída — o preço vem do
      // fechamento do próprio corte. `CAPTURE` sobrevive só nas linhas
      // gravadas antes disso, e é o que torna "reconstruído vence
      // capturado" uma regra sobre o passado, não uma escolha por
      // gravação. Sem a procedência na linha, os dois seriam
      // indistinguíveis depois.
      patrimony.getMarketCompositionAt.mockResolvedValue(
        marketComposition(3, 1),
      );
      await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      const mercado = repo.save.mock.calls as Record<string, unknown>[][][];
      for (const row of mercado[0][0]) {
        expect(row.priceSource).toBe(SnapshotPriceSource.HISTORICAL_SERIES);
      }

      repo.save.mockClear();
      await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.COST },
        AGOSTO,
      );

      const custo = repo.save.mock.calls as Record<string, unknown>[][][];
      for (const row of custo[0][0]) {
        // COST não tem preço nenhum, e alegar fonte de preço seria estado
        // sem significado. O CHECK do banco recusa os dois sentidos.
        expect(row.priceSource).toBeNull();
      }
    });

    it('a ressalva do preço muda com a PROCEDÊNCIA — não semeia dúvida sobre o ponto certo', async () => {
      // Num ponto reconstruído o preço É o do fechamento; dizer "pode não
      // ser o do fechamento" poria dúvida sobre o número certo. Num ponto
      // capturado a ressalva vale inteira: capturar julho em setembro usa o
      // preço de setembro.
      const linha = (source: SnapshotPriceSource) => ({
        referenceMonth: '2026-07-01',
        assetClass: AssetClass.ACAO,
        value: new Decimal('1300'),
        valuation: SnapshotValuation.MARKET,
        pricedPositions: 1,
        positionsAtCost: 0,
        priceAsOf: '2026-07-31',
        priceSource: source,
        capturedAt: AGOSTO,
      });

      repo.find.mockResolvedValue([
        linha(SnapshotPriceSource.HISTORICAL_SERIES),
      ]);
      const [reconstruido] = await service.findSeries(userId, {
        basis: PatrimonyBasis.MARKET,
      });
      expect(reconstruido.doesNotAnswer).toContain(
        'o preço é o do último pregão até o fechamento',
      );
      expect(reconstruido.doesNotAnswer).not.toContain('pode não ser');

      repo.find.mockResolvedValue([linha(SnapshotPriceSource.CAPTURE)]);
      const [capturado] = await service.findSeries(userId, {
        basis: PatrimonyBasis.MARKET,
      });
      expect(capturado.doesNotAnswer).toContain('pode não ser o do fechamento');
    });

    it('o ponto soma os contadores das classes', async () => {
      patrimony.getMarketCompositionAt.mockResolvedValue(
        marketComposition(3, 1),
      );

      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      // 3 cotadas de ação + 1 aplicação a modelo; 1 posição a custo.
      expect(result.snapshot.composition).toMatchObject({
        pricedPositions: 4,
        positionsAtCost: 1,
        priceAsOf: '2026-09-14',
      });
    });

    it('classe ZERADA não empurra o ponto para MISTA', async () => {
      // Carteira só de ações cotadas: BDR, CRIPTO e RENDA_FIXA são linhas
      // com 0 marcadas COST. Se elas contassem, TODO ponto sairia MISTA e
      // o rótulo perderia o sentido justamente no caso limpo.
      patrimony.getMarketCompositionAt.mockResolvedValue(
        composition('1300', '0', {
          acaoClass: klass('1300', SnapshotValuation.MARKET, 2, 0),
          rendaFixaClass: klass('0'),
          oldestPriceAsOf: '2026-09-14',
        }),
      );

      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      expect(result.snapshot.composition.valuation).toBe(
        SnapshotValuation.MARKET,
      );
    });

    it('classes com valorizações diferentes fazem o ponto MISTA', async () => {
      patrimony.getMarketCompositionAt.mockResolvedValue(
        marketComposition(3, 1),
      );

      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      expect(result.snapshot.composition.valuation).toBe(
        SnapshotValuation.MISTA,
      );
    });

    it('priceAsOf do ponto é a data mais VELHA entre as linhas', async () => {
      repo.find.mockResolvedValue([]);
      patrimony.getMarketCompositionAt.mockResolvedValue(
        marketComposition(2, 0, '2026-08-03'),
      );
      await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      const calls = repo.save.mock.calls[0] as { priceAsOf: string }[][];
      const rows = calls[0];
      // A mais nova diria que o número é fresco quando metade dele não é.
      expect(new Set(rows.map((r) => r.priceAsOf))).toEqual(
        new Set(['2026-08-03']),
      );
    });
  });

  /**
   * A constante MENTIA POR OMISSÃO: um ponto MARKET com metade das
   * posições a custo dizia exatamente a mesma frase que um inteiramente
   * cotado. Rótulo que não muda quando o dado muda não está viajando com
   * o dado.
   */
  describe('doesNotAnswer derivado do ponto', () => {
    it('nomeia as posições que entraram a custo', async () => {
      patrimony.getMarketCompositionAt.mockResolvedValue(
        composition('1300', '0', {
          acaoClass: klass('1300', SnapshotValuation.MISTA, 3, 2),
          rendaFixaClass: klass('0'),
          oldestPriceAsOf: '2026-09-14',
        }),
      );

      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      expect(result.snapshot.doesNotAnswer).toMatch(/2 posições sem cotação/);
      expect(result.snapshot.doesNotAnswer).toMatch(/14\/09\/2026/);
    });

    it('ponto inteiramente cotado NÃO fala em custo', async () => {
      patrimony.getMarketCompositionAt.mockResolvedValue(
        composition('1300', '0', {
          acaoClass: klass('1300', SnapshotValuation.MARKET, 3, 0),
          rendaFixaClass: klass('0'),
          oldestPriceAsOf: '2026-09-14',
        }),
      );

      const result = await service.capture(
        userId,
        { month: '2026-07', basis: PatrimonyBasis.MARKET },
        AGOSTO,
      );

      // É este par de testes que prova que a frase é DERIVADA: se ela
      // fosse constante, os dois casos diriam a mesma coisa.
      expect(result.snapshot.doesNotAnswer).not.toMatch(/sem cotação/);
    });

    it('COST segue com a frase constante — em COST tudo é COST', async () => {
      const result = await service.capture(
        userId,
        { month: '2026-07' },
        AGOSTO,
      );

      expect(result.snapshot.doesNotAnswer).toBe(
        BASIS_LABELS[PatrimonyBasis.COST].doesNotAnswer,
      );
    });
  });
});

describe('PatrimonySnapshotService — a decomposição do mês (G = V_fim − V_início − F)', () => {
  let service: PatrimonySnapshotService;
  let repo: {
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let patrimony: {
    getCostCompositionAt: jest.Mock;
    getMarketCompositionAt: jest.Mock;
    getFirstMovementDate: jest.Mock;
    getNetFlowsByMonth: jest.Mock;
    getDatedFlowsByMonth: jest.Mock;
    getProventoCountsByMonth: jest.Mock;
    loadMarketHistory: jest.Mock;
  };
  let cdi: { window: jest.Mock };

  const userId = 1047;

  /** Uma linha de snapshot MARKET, com a composição que decide a recusa. */
  const linha = (
    mes: string,
    valor: string,
    over: Partial<{
      valuation: SnapshotValuation;
      positionsAtCost: number;
      pricedPositions: number;
      priceSource: SnapshotPriceSource;
      assetClass: AssetClass;
    }> = {},
  ) => ({
    userId,
    referenceMonth: mes,
    basis: PatrimonyBasis.MARKET,
    assetClass: over.assetClass ?? AssetClass.ACAO,
    value: new Decimal(valor),
    valuation: over.valuation ?? SnapshotValuation.MARKET,
    pricedPositions: over.pricedPositions ?? 2,
    positionsAtCost: over.positionsAtCost ?? 0,
    priceAsOf: `${mes.slice(0, 7)}-28`,
    priceSource: over.priceSource ?? SnapshotPriceSource.HISTORICAL_SERIES,
    capturedAt: new Date('2026-08-23T12:00:00.000Z'),
  });

  /**
   * Um `find` que separa as duas consultas pelo OPERADOR do `where`:
   * `LessThan` é a busca do ponto anterior, qualquer outra coisa é a série.
   */
  const anteriorDe =
    (
      anterior: ReturnType<typeof linha>[],
      serieLinhas: ReturnType<typeof linha>[],
    ) =>
    ({ where }: { where: { referenceMonth?: { type?: string } } }) =>
      Promise.resolve(
        where.referenceMonth?.type === 'lessThan' ? anterior : serieLinhas,
      );

  const serie = async (
    linhas: ReturnType<typeof linha>[],
    fluxos: Record<string, string | { date: string; amount: string }[]> = {},
    query: Record<string, string> = {},
    proventos: Record<string, { count: number; total: string }> = {},
  ) => {
    repo.find.mockResolvedValue(linhas);
    // Fluxo datado no dia 1 por default: `F` é a soma, então tudo o que os
    // testes de GANHO já afirmavam continua valendo. Quem precisa exercitar
    // a data (a rentabilidade) informa `2026-07-25:5000` na chave.
    patrimony.getDatedFlowsByMonth.mockResolvedValue(
      new Map(
        Object.entries(fluxos).map(([mes, v]) => [
          mes,
          typeof v === 'string'
            ? [{ date: mes, amount: new Decimal(v) }]
            : v.map((f) => ({ date: f.date, amount: new Decimal(f.amount) })),
        ]),
      ),
    );
    patrimony.getProventoCountsByMonth.mockResolvedValue(
      new Map(
        Object.entries(proventos).map(([mes, p]) => [
          mes,
          { count: p.count, total: new Decimal(p.total) },
        ]),
      ),
    );
    return service.findSeries(userId, {
      basis: PatrimonyBasis.MARKET,
      ...query,
    });
  };

  beforeEach(async () => {
    repo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data: unknown) => data),
      save: jest.fn((rows: unknown) => Promise.resolve(rows)),
      remove: jest.fn((rows: unknown) => Promise.resolve(rows)),
    };
    patrimony = {
      getCostCompositionAt: jest.fn(),
      getMarketCompositionAt: jest.fn(),
      getFirstMovementDate: jest.fn(),
      getNetFlowsByMonth: jest.fn().mockResolvedValue(new Map()),
      getDatedFlowsByMonth: jest.fn().mockResolvedValue(new Map()),
      getProventoCountsByMonth: jest.fn().mockResolvedValue(new Map()),
      loadMarketHistory: jest.fn(),
    };
    cdi = { window: jest.fn(janelaDeCdi()) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PatrimonySnapshotService,
        { provide: getRepositoryToken(PatrimonySnapshot), useValue: repo },
        { provide: PatrimonyService, useValue: patrimony },
        { provide: CdiSeriesService, useValue: cdi },
      ],
    }).compile();

    service = moduleRef.get(PatrimonySnapshotService);
  });

  it('desconta o APORTE: subir com dinheiro novo não é ganho', async () => {
    // 10.000 viram 11.500 com 1.000 aportados. O ganho é 500, não 1.500 —
    // e essa diferença é a razão inteira desta decomposição existir.
    const pontos = await serie(
      [linha('2026-06-01', '10000'), linha('2026-07-01', '11500')],
      { '2026-07-01': '1000' },
    );

    const julho = pontos[1].monthlyGain!;
    expect(julho.value?.toFixed(2)).toBe('500.00');
    expect(julho.netFlow.toFixed(2)).toBe('1000.00');
    expect(julho.startValue?.toFixed(2)).toBe('10000.00');
    expect(julho.previousMonth).toBe('2026-06-01');
  });

  it('desconta o RESGATE: cair porque saiu dinheiro não é prejuízo', async () => {
    const pontos = await serie(
      [linha('2026-06-01', '10000'), linha('2026-07-01', '9800')],
      { '2026-07-01': '-500' },
    );

    expect(pontos[1].monthlyGain!.value?.toFixed(2)).toBe('300.00');
  });

  it('RECUSA quando a posição a custo passou a ter cotação', async () => {
    // Julho com a PETR4 a custo, agosto com ela cotada: a diferença contém
    // a chegada da cotação, que é valorização fabricada.
    const pontos = await serie([
      linha('2026-06-01', '10000', {
        valuation: SnapshotValuation.MISTA,
        positionsAtCost: 1,
      }),
      linha('2026-07-01', '13000'),
    ]);

    const julho = pontos[1].monthlyGain!;
    expect(julho.value).toBeNull();
    expect(julho.refusedBecause).toMatch(/composição mudou/);
    expect(julho.refusedBecause).toMatch(/MISTA/);
  });

  it('RECUSA quando só o CONTADOR de posições sem cotação sai do zero', async () => {
    // Mesmo rótulo nos dois meses não basta: uma posição que perde a
    // cotação faz o valor dela travar no custo.
    const pontos = await serie([
      linha('2026-06-01', '10000', {
        valuation: SnapshotValuation.MISTA,
        positionsAtCost: 0,
      }),
      linha('2026-07-01', '13000', {
        valuation: SnapshotValuation.MISTA,
        positionsAtCost: 2,
      }),
    ]);

    expect(pontos[1].monthlyGain!.value).toBeNull();
    expect(pontos[1].monthlyGain!.refusedBecause).toMatch(/sem cotação/);
  });

  it('RECUSA quando um mês é CAPTURA e o outro é reconstrução', async () => {
    const pontos = await serie([
      linha('2026-06-01', '10000', {
        priceSource: SnapshotPriceSource.CAPTURE,
      }),
      linha('2026-07-01', '11000'),
    ]);

    expect(pontos[1].monthlyGain!.value).toBeNull();
    expect(pontos[1].monthlyGain!.refusedBecause).toMatch(
      /não foram apurados do mesmo jeito/,
    );
  });

  it('RECUSA quando o mês anterior FALTA na série', async () => {
    // Junho ausente: a diferença entre maio e julho cobre dois meses, e o
    // campo promete o ganho DO mês.
    const pontos = await serie([
      linha('2026-05-01', '10000'),
      linha('2026-07-01', '11000'),
    ]);

    expect(pontos[1].monthlyGain!.value).toBeNull();
    expect(pontos[1].monthlyGain!.refusedBecause).toMatch(/maio de 2026/);
    expect(pontos[1].monthlyGain!.refusedBecause).toMatch(/Reconstrua a série/);
  });

  it('o PRIMEIRO ponto da série não tem ganho, e diz por quê', async () => {
    const pontos = await serie([linha('2026-06-01', '10000')]);

    expect(pontos[0].monthlyGain!.value).toBeNull();
    expect(pontos[0].monthlyGain!.refusedBecause).toMatch(/primeiro mês/);
  });

  it('o recorte NÃO tira o ganho do primeiro ponto: busca o mês anterior fora dele', async () => {
    // Filtrar de julho em diante não pode fazer julho perder o ganho — o
    // mês anterior existe no banco, só não foi pedido. Sem isso, quem olha
    // um ano de cada vez veria um buraco todo janeiro.
    repo.find
      .mockResolvedValueOnce([linha('2026-07-01', '11500')])
      .mockResolvedValueOnce([linha('2026-06-01', '10000')]);
    patrimony.getDatedFlowsByMonth.mockResolvedValue(
      new Map([
        ['2026-07-01', [{ date: '2026-07-01', amount: new Decimal('1000') }]],
      ]),
    );

    const pontos = await service.findSeries(userId, {
      basis: PatrimonyBasis.MARKET,
      from: '2026-07',
    });

    expect(pontos[0].monthlyGain!.value?.toFixed(2)).toBe('500.00');
    expect(pontos[0].monthlyGain!.previousMonth).toBe('2026-06-01');
  });

  describe('a RENTABILIDADE em porcentagem', () => {
    it('o DIA do aporte muda a taxa — é o que Dietz existe para ver', async () => {
      // Mesmo V_ini, mesmo V_fim, mesmo aporte: só o dia muda. Um
      // denominador sem data daria o MESMO número nos dois.
      const [, tarde] = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '15100')],
        { '2026-07-01': [{ date: '2026-07-25', amount: '5000' }] },
      );
      const [, cedo] = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '15100')],
        { '2026-07-01': [{ date: '2026-07-01', amount: '5000' }] },
      );

      // O ganho em reais é o MESMO nos dois; a taxa não.
      expect(tarde.monthlyGain!.value?.toFixed(2)).toBe('100.00');
      expect(cedo.monthlyGain!.value?.toFixed(2)).toBe('100.00');
      // Julho tem 31 dias: peso (31−25)/31. Um 30 escrito à mão daria 0,93 —
      // e é o erro que o teste de fevereiro em `dietz.util.spec.ts` fecha.
      expect(tarde.monthlyGain!.percent?.toFixed(2)).toBe('0.91');
      expect(cedo.monthlyGain!.percent?.toFixed(2)).toBe('0.67');
    });

    it('mês sem fluxo: a taxa é o ganho sobre o patrimônio inicial', async () => {
      const [, ponto] = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '10300')],
        {},
      );

      expect(ponto.monthlyGain!.percent?.toFixed(2)).toBe('3.00');
      expect(ponto.monthlyGain!.percentRefusedBecause).toBeNull();
    });

    it('QUINTA RECUSA: capital exposto pouco tempo não vira taxa', async () => {
      // O caso medido: vendeu tudo no dia 5, e R$ 100 de ganho viraria
      // 6,00% — contra 1,07% se a venda fosse no dia 28.
      const [, ponto] = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '100')],
        { '2026-07-01': [{ date: '2026-07-05', amount: '-10000' }] },
      );

      // ⚠️ O GANHO EM REAIS CONTINUA VALENDO. Foram R$ 100 mesmo; o que
      // não dá para afirmar é a taxa. São dois campos e dois estados.
      expect(ponto.monthlyGain!.value?.toFixed(2)).toBe('100.00');
      expect(ponto.monthlyGain!.percent).toBeNull();
      expect(ponto.monthlyGain!.percentRefusedBecause).toMatch(
        /ficou investido/,
      );
      expect(ponto.monthlyGain!.percentRefusedBecause).toMatch(
        /ganho em reais continua/,
      );
    });

    it('vender tudo TARDE não recusa: o capital esteve lá o mês quase inteiro', async () => {
      const [, ponto] = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '100')],
        { '2026-07-01': [{ date: '2026-07-28', amount: '-10000' }] },
      );

      expect(ponto.monthlyGain!.percent).not.toBeNull();
    });

    it('as QUATRO recusas do ganho levam a taxa junto, sem exceção', async () => {
      // Troca de base: o ganho é recusado, e a porcentagem não pode
      // sobreviver a ele — ela é o mesmo G dividido.
      const [, ponto] = await serie(
        [
          linha('2026-06-01', '10000'),
          linha('2026-07-01', '11500', {
            valuation: SnapshotValuation.MISTA,
            positionsAtCost: 1,
          }),
        ],
        {},
      );

      expect(ponto.monthlyGain!.value).toBeNull();
      expect(ponto.monthlyGain!.refusedBecause).toBeTruthy();
      expect(ponto.monthlyGain!.percent).toBeNull();
      // A razão fica em `refusedBecause`, não duplicada no campo da taxa:
      // quem recusou foi o ganho.
      expect(ponto.monthlyGain!.percentRefusedBecause).toBeNull();
    });

    /**
     * ⚠️ ACHADO, e é ANTERIOR a este bloco: o mês que sai do zero é recusado
     * pela TROCA DE BASE, antes de a taxa ser cogitada.
     *
     * `compositionOf` ignora linha zerada ao montar o rótulo — decisão certa
     * e documentada, para que uma carteira só de ações não saia MISTA por
     * causa das três classes em zero. Mas um ponto INTEIRAMENTE zerado fica
     * sem rótulo nenhum e cai no default COST, então a sequência
     * "vazio → com dinheiro" vira COST → MARKET e bate na primeira recusa.
     *
     * A recusa é defensável (comparar mês vazio com mês cheio não diz o que
     * a carteira rendeu), mas a RAZÃO exibida fala de troca de base quando o
     * que houve foi carteira vazia. Não corrijo aqui: é comportamento do
     * ganho, não da taxa, e mexer nele de carona misturaria dois blocos.
     *
     * A propriedade que este teste queria — Dietz não divide por `V_ini`, e
     * portanto sobrevive ao início do zero — está provada onde ela mora, em
     * `dietz.util.spec.ts`.
     */
    it('mês que sai do ZERO é recusado antes da taxa, pelo rótulo do ponto', async () => {
      const [, ponto] = await serie(
        [linha('2026-06-01', '0'), linha('2026-07-01', '5050')],
        { '2026-07-01': [{ date: '2026-07-01', amount: '5000' }] },
      );

      expect(ponto.monthlyGain!.refusedBecause).toMatch(
        /COST e este como MARKET/,
      );
      expect(ponto.monthlyGain!.percent).toBeNull();
      // A taxa não inventa uma segunda razão: quem recusou foi o ganho.
      expect(ponto.monthlyGain!.percentRefusedBecause).toBeNull();
    });

    it('carteira vazia nas duas pontas: recusa própria, sem divisão por zero', async () => {
      const [, ponto] = await serie(
        [linha('2026-06-01', '0'), linha('2026-07-01', '0')],
        {},
      );

      expect(ponto.monthlyGain!.percent).toBeNull();
      expect(ponto.monthlyGain!.percentRefusedBecause).toMatch(
        /capital investido/,
      );
    });
  });

  describe('a ressalva do provento MUDA de texto, e nunca some', () => {
    // ⚠️ O ponto mais delicado do Bloco 4b. Antes dele o provento não era
    // descontado, e a frase dizia isso. Agora o provento LANÇADO entra em
    // `netFlow` — e apagar a frase teria trocado um vazamento declarado
    // por um NÃO declarado: quem não lança o provento continua com o
    // ganho subestimado, do mesmo jeito e pelo mesmo valor.

    it('sem provento lançado: a ressalva inteira de antes', async () => {
      const pontos = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '11500')],
        { '2026-07-01': '1000' },
      );

      for (const ponto of pontos) {
        expect(ponto.monthlyGain!.doesNotAnswer).toMatch(/dividendos e JCP/);
        expect(ponto.monthlyGain!.doesNotAnswer).toMatch(/data-ex/);
        expect(ponto.monthlyGain!.doesNotAnswer).toMatch(
          /nenhum foi registrado/,
        );
      }
      // E o ponto que TEM ganho também carrega a ressalva.
      expect(pontos[1].monthlyGain!.value).not.toBeNull();
    });

    it('com provento lançado: diz quantos, e AINDA declara o que falta', async () => {
      const pontos = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '11500')],
        { '2026-07-01': '1000' },
        {},
        { '2026-07-01': { count: 2, total: '180.00' } },
      );

      const texto = pontos[1].monthlyGain!.doesNotAnswer;
      expect(texto).toMatch(/já desconta 2 proventos/);
      // Vírgula decimal e ponto de milhar: a frase chega à TELA, ao lado
      // de um valor que o front escreve "R$ 180,00". O `toFixed` é o
      // formato do contrato, e não pode vazar para dentro de frase.
      expect(texto).toMatch(/R\$ 180,00/);
      expect(texto).not.toMatch(/180\.00/);
      // A metade que não pode sumir: o que NÃO foi lançado continua fora.
      expect(texto).toMatch(/não lançou|não lançado/);
      expect(texto).toMatch(/15% retidos na fonte/);
    });

    it('a ressalva sai TAMBÉM no ponto que tem ganho, nos dois estados', async () => {
      const [, comProvento] = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '11500')],
        { '2026-07-01': '1000' },
        {},
        { '2026-07-01': { count: 1, total: '90.00' } },
      );

      expect(comProvento.monthlyGain!.value).not.toBeNull();
      expect(comProvento.monthlyGain!.doesNotAnswer.length).toBeGreaterThan(0);
    });

    it('mês SEM provento numa série que tem: cada ponto fala de si', async () => {
      // O tally é por mês. Um único texto para a série inteira diria
      // "já desconta 2 proventos" num mês que não teve nenhum.
      const pontos = await serie(
        [linha('2026-06-01', '10000'), linha('2026-07-01', '11500')],
        { '2026-07-01': '1000' },
        {},
        { '2026-07-01': { count: 2, total: '180.00' } },
      );

      expect(pontos[0].monthlyGain!.doesNotAnswer).toMatch(
        /nenhum foi registrado/,
      );
      expect(pontos[1].monthlyGain!.doesNotAnswer).toMatch(/já desconta/);
    });
  });

  it('a parte a CUSTO estável não recusa, mas é declarada', async () => {
    // Nos dois meses a mesma posição está sem cotação: não há troca de
    // base, então o ganho vale — mas vale só para o resto da carteira.
    const pontos = await serie(
      [
        linha('2026-06-01', '10000', {
          valuation: SnapshotValuation.MISTA,
          positionsAtCost: 1,
        }),
        linha('2026-07-01', '10800', {
          valuation: SnapshotValuation.MISTA,
          positionsAtCost: 1,
        }),
      ],
      { '2026-07-01': '300' },
    );

    expect(pontos[1].monthlyGain!.value?.toFixed(2)).toBe('500.00');
    expect(pontos[1].monthlyGain!.doesNotAnswer).toMatch(/entrou pelo custo/);
  });

  it('a série a CUSTO não ganha decomposição: ali a variação É o aporte', async () => {
    repo.find.mockResolvedValue([
      {
        ...linha('2026-06-01', '10000'),
        basis: PatrimonyBasis.COST,
        priceSource: null,
      },
    ]);

    const pontos = await service.findSeries(userId, {
      basis: PatrimonyBasis.COST,
    });

    expect(pontos[0].monthlyGain).toBeUndefined();
    expect(patrimony.getDatedFlowsByMonth).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ "PRIMEIRO MÊS DA SÉRIE" AFIRMAVA UMA COISA QUE PODIA SER FALSA.
   *
   * `pointBefore` procurava o mês EXATAMENTE anterior, e devolver `null`
   * significava duas coisas incompatíveis: não existe ponto nenhum antes
   * deste (aí a frase está certa), ou existe, mas com um buraco no meio (aí
   * ela está errada).
   *
   * Com a série tendo maio e pulando junho, um recorte a partir de julho
   * respondia "este é o primeiro mês da série a mercado" — e maio estava lá.
   * A recusa continua sendo a certa; a RAZÃO é que estava errada, e razão
   * errada manda a pessoa reconstruir a coisa errada.
   */
  it('mês anterior FALTANDO não é "primeiro da série": a razão nomeia o buraco', async () => {
    // ⚠️ O FAKE HONRA O OPERADOR. `findSeries` e `pointBefore` chamam o
    // MESMO `find`, e o que os separa é o operador do `where`: `Between`
    // para o recorte, `LessThan` para o ponto anterior. Um mock que devolve
    // as mesmas linhas para os dois faz o ponto anterior "achar" o próprio
    // mês consultado — e o teste passa a medir o mock.
    repo.find.mockImplementation(
      anteriorDe([linha('2026-05-01', '9000')], [linha('2026-07-01', '11000')]),
    );
    patrimony.getDatedFlowsByMonth.mockResolvedValue(new Map());

    const pontos = await service.findSeries(userId, {
      basis: PatrimonyBasis.MARKET,
      from: '2026-07',
    });

    const julho = pontos[0].monthlyGain!;
    expect(julho.value).toBeNull();
    expect(julho.refusedBecause).toMatch(/maio de 2026/);
    expect(julho.refusedBecause).not.toMatch(/primeiro mês/);
  });

  it('sem NENHUM ponto anterior, a frase do primeiro mês continua valendo', async () => {
    repo.find.mockImplementation(
      anteriorDe([], [linha('2026-07-01', '11000')]),
    );
    patrimony.getDatedFlowsByMonth.mockResolvedValue(new Map());

    const pontos = await service.findSeries(userId, {
      basis: PatrimonyBasis.MARKET,
      from: '2026-07',
    });

    expect(pontos[0].monthlyGain!.refusedBecause).toMatch(/primeiro mês/);
  });

  /**
   * O GANHO DO ÚLTIMO MÊS, que é o que a tela Início consome.
   *
   * Testado aqui, e não só pelo dashboard: lá o método é MOCKADO, então
   * nenhum teste daquele arquivo exercita a conta. Medido — com estes testes
   * ausentes, trocar `DESC` por `ASC` na busca e zerar o fluxo passavam os
   * dois sem derrubar nada.
   */
  describe('getLatestMarketGain', () => {
    /** `find` que separa a busca do último mês da busca do ponto anterior. */
    const banco =
      (linhas: ReturnType<typeof linha>[]) =>
      ({
        where,
        order,
      }: {
        where: { referenceMonth?: { type?: string; value?: unknown } };
        order?: { referenceMonth?: string };
      }) => {
        const alvo = where.referenceMonth;
        if (alvo?.type === 'lessThan') {
          const limite = String(alvo.value);
          const antes = linhas.filter((l) => l.referenceMonth < limite);
          return Promise.resolve(
            [...antes].sort((a, b) =>
              b.referenceMonth.localeCompare(a.referenceMonth),
            ),
          );
        }
        const ordenado = [...linhas].sort((a, b) =>
          order?.referenceMonth === 'DESC'
            ? b.referenceMonth.localeCompare(a.referenceMonth)
            : a.referenceMonth.localeCompare(b.referenceMonth),
        );
        return Promise.resolve(ordenado);
      };

    it('usa o ÚLTIMO mês da série, não o primeiro', async () => {
      repo.find.mockImplementation(
        banco([
          linha('2026-05-01', '5000'),
          linha('2026-06-01', '10000'),
          linha('2026-07-01', '11500'),
        ]),
      );
      patrimony.getDatedFlowsByMonth.mockResolvedValue(new Map());

      const ultimo = await service.getLatestMarketGain(userId);

      expect(ultimo!.referenceMonth).toBe('2026-07-01');
      expect(ultimo!.gain.previousMonth).toBe('2026-06-01');
      expect(ultimo!.gain.endValue.toFixed(2)).toBe('11500.00');
    });

    it('DESCONTA O FLUXO: subir com dinheiro novo não é ganho', async () => {
      repo.find.mockImplementation(
        banco([linha('2026-06-01', '10000'), linha('2026-07-01', '11500')]),
      );
      patrimony.getDatedFlowsByMonth.mockResolvedValue(
        new Map([
          ['2026-07-01', [{ date: '2026-07-01', amount: new Decimal('1000') }]],
        ]),
      );

      const ultimo = await service.getLatestMarketGain(userId);

      // 11.500 − 10.000 − 1.000 aportados = 500, não 1.500.
      expect(ultimo!.gain.value!.toFixed(2)).toBe('500.00');
      expect(ultimo!.gain.netFlow.toFixed(2)).toBe('1000.00');
    });

    it('pede o fluxo SÓ do mês do ponto, não da série inteira', async () => {
      repo.find.mockImplementation(
        banco([linha('2026-01-01', '1000'), linha('2026-07-01', '11500')]),
      );
      patrimony.getDatedFlowsByMonth.mockResolvedValue(new Map());

      await service.getLatestMarketGain(userId);

      expect(patrimony.getDatedFlowsByMonth).toHaveBeenCalledWith(
        userId,
        '2026-07-01',
        '2026-07-01',
      );
    });

    it('a recusa viaja inteira: composição diferente entre os dois meses', async () => {
      repo.find.mockImplementation(
        banco([
          linha('2026-06-01', '10000', { positionsAtCost: 1 }),
          linha('2026-07-01', '11500'),
        ]),
      );
      patrimony.getDatedFlowsByMonth.mockResolvedValue(new Map());

      const ultimo = await service.getLatestMarketGain(userId);

      expect(ultimo!.gain.value).toBeNull();
      expect(ultimo!.gain.refusedBecause).toBeTruthy();
      // A ressalva do provento sai MESMO na recusa.
      expect(ultimo!.gain.doesNotAnswer).toMatch(/dividendo|JCP/i);
    });

    it('sem série a mercado devolve null, e isso não é erro', async () => {
      repo.find.mockResolvedValue([]);

      expect(await service.getLatestMarketGain(userId)).toBeNull();
    });

    it('mês anterior faltando: recusa nomeando o mês achado', async () => {
      repo.find.mockImplementation(
        banco([linha('2026-05-01', '9000'), linha('2026-07-01', '11500')]),
      );
      patrimony.getDatedFlowsByMonth.mockResolvedValue(new Map());

      const ultimo = await service.getLatestMarketGain(userId);

      expect(ultimo!.gain.value).toBeNull();
      expect(ultimo!.gain.refusedBecause).toMatch(/maio de 2026/);
    });
  });

  /**
   * A CARTEIRA CONTRA O CDI.
   *
   * O número é a rentabilidade do mês sobre o rendimento do CDI no mesmo mês.
   * O que estes testes guardam não é a aritmética — essa está em
   * `benchmark.util.spec.ts` — é QUANDO ele sai e quando não sai, que é onde
   * um número com aparência de veredito faz estrago.
   */
  describe('a comparação contra o CDI', () => {
    /** Duas linhas do mesmo mês: ações e renda fixa, para mexer na fatia. */
    const mes = (m: string, acao: string, rendaFixa?: string) => [
      linha(m, acao),
      ...(rendaFixa
        ? [linha(m, rendaFixa, { assetClass: AssetClass.RENDA_FIXA })]
        : []),
    ];

    it('sai com o índice ao lado — o denominador é visível', async () => {
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '10100'),
      ]);
      const bench = pontos[1].monthlyGain!.benchmark!;

      // 100 sobre 10.000 = 1,00% da carteira; o CDI do julho gerado rende
      // ~0,88% em 23 dias úteis a 0,04% ao dia.
      expect(pontos[1].monthlyGain!.percent!.toString()).toBe('1');
      expect(bench.indexPercent).not.toBeNull();
      expect(bench.percentOfIndex).not.toBeNull();
      expect(bench.refusedBecause).toBeNull();
      // A razão é a divisão das duas, e não outra coisa.
      expect(bench.percentOfIndex!.toString()).toBe(
        new Decimal('1')
          .dividedBy(bench.indexPercent!)
          .times(100)
          .toDecimalPlaces(2)
          .toString(),
      );
    });

    it('o RECORTE vem como texto — a tela não escreve o dela', async () => {
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '10100'),
      ]);

      expect(pontos[1].monthlyGain!.benchmark!.scopeLabel).toMatch(/carteira/i);
      expect(pontos[1].monthlyGain!.benchmark!.index).toBe('CDI');
    });

    it('a ressalva sai SEMPRE, inclusive com número, e nomeia o viés do provento', async () => {
      // O CDI não tem data-ex e a carteira tem: o erro anda todo para um
      // lado só. Um aviso que só aparecesse na falha faria o número parecer
      // limpo justamente quando é usado.
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '10100'),
      ]);
      const bench = pontos[1].monthlyGain!.benchmark!;

      expect(bench.percentOfIndex).not.toBeNull();
      expect(bench.doesNotAnswer).toMatch(/data-ex/);
    });

    it('a fatia de renda fixa é nomeada em REAIS, não como ressalva vaga', async () => {
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '8000', '2000'),
      ]);
      const bench = pontos[1].monthlyGain!.benchmark!;

      // 2.000 de 10.000 é minoria: o número sai, e a frase diz o tamanho.
      expect(bench.percentOfIndex).not.toBeNull();
      expect(bench.doesNotAnswer).toContain('R$ 2.000,00');
      expect(bench.doesNotAnswer).toContain('R$ 10.000,00');
    });

    it('⚠️ RECUSA quando a renda fixa DOMINA o que seria comparado', async () => {
      // Parte do numerador É o denominador: um CDB indexado devolve a taxa
      // contratada dele, e o resultado pareceria um veredito sem ser um.
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '2000', '8100'),
      ]);
      const bench = pontos[1].monthlyGain!.benchmark!;

      expect(bench.percentOfIndex).toBeNull();
      expect(bench.refusedBecause).toContain('R$ 8.100,00');
      // E a rentabilidade acima continua de pé — a recusa é só da comparação.
      expect(pontos[1].monthlyGain!.percent).not.toBeNull();
    });

    it('⚠️ diz "renda fixa", NUNCA "indexada ao CDI" — o snapshot não separa', async () => {
      // Prefixado conta na fatia e não é tautológico. Afirmar que a fatia é
      // indexada seria dizer o que não se sabe.
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '8000', '2000'),
      ]);
      const frase = pontos[1].monthlyGain!.benchmark!.doesNotAnswer;

      expect(frase).toMatch(/renda fixa/);
      expect(frase).not.toMatch(/^[^.]*indexada ao CDI[^.]*estão/);
    });

    /**
     * ⚠️ **O ACHADO DA SONDAGEM, e o defeito que ele evita.**
     *
     * `CdiSeriesService.window()` LANÇA `ServiceUnavailableException` quando
     * não há série nenhuma. Isso é o certo no resgate de renda fixa, onde a
     * resposta inteira depende do CDI. Aqui derrubaria a série de patrimônio
     * e o dashboard por causa de UM campo — num dia em que o Banco Central
     * não respondeu, e com o ganho, a rentabilidade e o total perfeitamente
     * válidos.
     *
     * Só aparece no dia em que o BCB cai, então tem que ter teste.
     */
    describe('o 503 da série do CDI vira recusa, e não derruba a resposta', () => {
      beforeEach(() => {
        cdi.window.mockRejectedValue(
          new ServiceUnavailableException('A série do CDI não está disponível'),
        );
      });

      it('a SÉRIE responde, com a comparação recusada', async () => {
        const pontos = await serie([
          ...mes('2026-06-01', '10000'),
          ...mes('2026-07-01', '10100'),
        ]);

        expect(pontos).toHaveLength(2);
        expect(pontos[1].monthlyGain!.value).not.toBeNull();
        expect(pontos[1].monthlyGain!.percent).not.toBeNull();
        expect(pontos[1].monthlyGain!.benchmark!.percentOfIndex).toBeNull();
        expect(pontos[1].monthlyGain!.benchmark!.refusedBecause).toMatch(
          /não está disponível/i,
        );
      });

      it('o DASHBOARD responde, pelo mesmo motivo', async () => {
        repo.find.mockImplementation(
          anteriorDe(
            [linha('2026-06-01', '10000')],
            [linha('2026-07-01', '10100')],
          ),
        );
        patrimony.getDatedFlowsByMonth.mockResolvedValue(new Map());

        const ultimo = await service.getLatestMarketGain(userId);

        expect(ultimo!.gain.percent).not.toBeNull();
        expect(ultimo!.gain.benchmark!.refusedBecause).toBeTruthy();
      });

      it('a recusa NÃO é zero, e diz isso', async () => {
        // Zero é plausível na tela e é o pior desfecho possível.
        const pontos = await serie([
          ...mes('2026-06-01', '10000'),
          ...mes('2026-07-01', '10100'),
        ]);
        const bench = pontos[1].monthlyGain!.benchmark!;

        expect(bench.percentOfIndex).toBeNull();
        expect(bench.indexPercent).toBeNull();
        expect(bench.refusedBecause).toMatch(/desconhecida|não é zero/i);
      });
    });

    /**
     * ⚠️ **AS DUAS RECUSAS PODEM VALER NO MESMO MÊS, e a ordem é decisão.**
     *
     * Carteira majoritariamente em renda fixa E série do CDI ainda curta: as
     * duas são verdade, e só uma frase cabe. Vence a da FATIA porque ela é
     * ESTRUTURAL — fala do que a carteira é, não some sozinha, e nenhuma
     * espera resolve. A da cobertura é TRANSITÓRIA: o Banco Central publica
     * amanhã e o número aparece.
     *
     * Invertida, a tela mandaria esperar a série a quem, publicada a série,
     * continuaria sem comparação nenhuma — conselho que não leva a lugar
     * nenhum, sobre um problema que não é o dele.
     */
    it('⚠️ ORDEM: com as DUAS valendo, vence a estrutural (fatia) e não a transitória (cobertura)', async () => {
      cdi.window.mockImplementation(
        janelaDeCdi({ coveredThrough: '2026-07-10' }),
      );
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '2000', '8100'),
      ]);
      const bench = pontos[1].monthlyGain!.benchmark!;

      // As duas condições valem de verdade neste ponto…
      expect(bench.percentOfIndex).toBeNull();
      // …e a frase é a da fatia, não a da cobertura.
      expect(bench.refusedBecause).toContain('renda fixa');
      expect(bench.refusedBecause).not.toMatch(/série do CDI/i);
      expect(bench.refusedBecause).not.toMatch(/10\/07\/2026/);
    });

    it('e com a fatia MINORITÁRIA a da cobertura volta a aparecer', async () => {
      // O teste acima só prova ordem se a segunda recusa REALMENTE valeria —
      // senão ele passaria com a da cobertura simplesmente não existindo.
      cdi.window.mockImplementation(
        janelaDeCdi({ coveredThrough: '2026-07-10' }),
      );
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '8000', '2000'),
      ]);

      expect(pontos[1].monthlyGain!.benchmark!.refusedBecause).toMatch(
        /10\/07\/2026/,
      );
    });

    it('⚠️ COBERTURA PARCIAL recusa: meio mês de CDI infla o resultado', async () => {
      // Mês fechado com série incompleta não pode virar "rendeu X% do CDI":
      // o denominador sairia menor do que foi.
      cdi.window.mockImplementation(
        janelaDeCdi({ coveredThrough: '2026-07-15' }),
      );
      const pontos = await serie([
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '10100'),
      ]);
      const bench = pontos[1].monthlyGain!.benchmark!;

      expect(bench.percentOfIndex).toBeNull();
      expect(bench.refusedBecause).toMatch(/15\/07\/2026/);
      expect(pontos[1].monthlyGain!.percent).not.toBeNull();
    });

    it('⚠️ a cobertura é conferida POR MÊS: a ponta curta não apaga os fechados', async () => {
      // A janela quase sempre termina incompleta — a taxa de hoje nunca está
      // publicada. Reprovar todos os meses por causa do último apagaria a
      // série inteira.
      cdi.window.mockImplementation(
        janelaDeCdi({ coveredThrough: '2026-07-20' }),
      );
      const pontos = await serie([
        ...mes('2026-05-01', '9000'),
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '10100'),
      ]);

      expect(pontos[1].monthlyGain!.benchmark!.percentOfIndex).not.toBeNull();
      expect(pontos[2].monthlyGain!.benchmark!.percentOfIndex).toBeNull();
    });

    /**
     * ⚠️ **A NULAGEM É POR CONSTRUÇÃO, e é o que impede a frase tripla.**
     *
     * `attachBenchmark` só roda na última linha do caminho feliz de
     * `attachPercent`, que só roda no caminho feliz de `gainBetween`. Com
     * ganho ou taxa recusados, `benchmark` sai `null` INTEIRO — e a tela não
     * empilha três explicações dizendo a mesma coisa.
     */
    describe('benchmark é null quando uma recusa acima já explica', () => {
      it('ganho recusado: sem benchmark, e sem frase repetida', async () => {
        const pontos = await serie([
          ...mes('2026-05-01', '9000'),
          ...mes('2026-07-01', '11500'),
        ]);

        expect(pontos[1].monthlyGain!.refusedBecause).toBeTruthy();
        expect(pontos[1].monthlyGain!.percentRefusedBecause).toBeNull();
        expect(pontos[1].monthlyGain!.benchmark).toBeNull();
      });

      it('primeiro mês da série: sem benchmark', async () => {
        const pontos = await serie([
          ...mes('2026-06-01', '10000'),
          ...mes('2026-07-01', '10100'),
        ]);

        expect(pontos[0].monthlyGain!.benchmark).toBeNull();
      });

      it('taxa recusada por exposição curta: sem benchmark', async () => {
        // Aportou quase tudo no fim do mês: o ganho em reais vale, a taxa
        // não — e a comparação, menos ainda.
        const pontos = await serie(
          [...mes('2026-06-01', '100'), ...mes('2026-07-01', '10200')],
          { '2026-07-01': [{ date: '2026-07-28', amount: '10000' }] },
        );

        expect(pontos[1].monthlyGain!.value).not.toBeNull();
        expect(pontos[1].monthlyGain!.percent).toBeNull();
        expect(pontos[1].monthlyGain!.percentRefusedBecause).toBeTruthy();
        expect(pontos[1].monthlyGain!.benchmark).toBeNull();
      });
    });

    it('UMA janela para a série toda, não uma por mês', async () => {
      // 69 pontos são 69 idas ao banco. É a mesma razão pela qual
      // `getDatedFlowsByMonth` faz uma consulta para a série inteira, e o que
      // torna o fatiamento equivalente é a associatividade do
      // `compoundFactor` — ver `compound-factor.util.spec.ts`.
      await serie([
        ...mes('2026-05-01', '9000'),
        ...mes('2026-06-01', '10000'),
        ...mes('2026-07-01', '10100'),
      ]);

      expect(cdi.window).toHaveBeenCalledTimes(1);
      expect(cdi.window).toHaveBeenCalledWith('2026-05-01', '2026-07-31');
    });
  });
});
