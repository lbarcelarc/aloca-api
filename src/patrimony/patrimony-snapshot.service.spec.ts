import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PatrimonySnapshotService } from './patrimony-snapshot.service';
import {
  PatrimonyBasis,
  PatrimonySnapshot,
} from './entities/patrimony-snapshot.entity';
import { PatrimonyService } from './patrimony.service';
import { FindOperator } from 'typeorm';
import { AssetClass } from '../assets/entities/asset.entity';

const AGOSTO = new Date('2026-08-23T12:00:00.000Z');

describe('PatrimonySnapshotService', () => {
  let service: PatrimonySnapshotService;
  let repo: { find: jest.Mock; create: jest.Mock; save: jest.Mock };
  let patrimony: {
    getCostCompositionAt: jest.Mock;
    getFirstMovementDate: jest.Mock;
  };

  const userId = 'user-1';

  const composition = (acao: string, rendaFixa = '0') => ({
    [AssetClass.ACAO]: new Decimal(acao),
    [AssetClass.BDR]: new Decimal(0),
    [AssetClass.CRIPTO]: new Decimal(0),
    [AssetClass.RENDA_FIXA]: new Decimal(rendaFixa),
  });

  beforeEach(async () => {
    repo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data: unknown) => data),
      save: jest.fn((rows: unknown) => Promise.resolve(rows)),
    };
    patrimony = {
      getCostCompositionAt: jest.fn().mockResolvedValue(composition('1000')),
      getFirstMovementDate: jest.fn().mockResolvedValue(null),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PatrimonySnapshotService,
        { provide: getRepositoryToken(PatrimonySnapshot), useValue: repo },
        { provide: PatrimonyService, useValue: patrimony },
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

  describe('basis MARKET', () => {
    it('é recusado enquanto não houver cotação', async () => {
      await expect(
        service.capture(
          userId,
          { month: '2026-07', basis: PatrimonyBasis.MARKET },
          AGOSTO,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('a recusa explica por que o campo existe mesmo assim', async () => {
      await expect(
        service.capture(
          userId,
          { month: '2026-07', basis: PatrimonyBasis.MARKET },
          AGOSTO,
        ),
      ).rejects.toThrow(/nunca seja confundida/);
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

      expect(result.staleMonthsWarning).toContain('2 mês(es) seguintes');
      expect(result.staleMonthsWarning).toContain('backfill');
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

      const warning = await service.ledgerChangeWarning('user-1', '2026-03-01');

      expect(warning).toContain('2 mês(es)');
      expect(warning).toContain('2026-03');
      expect(warning).toContain('backfill');
    });

    it('usa um operador INCLUSIVO no limite, e não o exclusivo', async () => {
      // A asserção direta sobre a fronteira: só existe o snapshot do mês da
      // operação. Com MoreThan o resultado é vazio e não haveria aviso
      // nenhum — o ponto mais óbvio da série ficaria mentindo em silêncio.
      repo.find = findApplyingOperator(['2026-03-01']);

      const warning = await service.ledgerChangeWarning('user-1', '2026-03-01');

      expect(warning).toBeDefined();
      expect(warning).toContain('1 mês(es)');
    });

    it('não avisa quando não há snapshot no período', async () => {
      repo.find = findApplyingOperator(['2026-01-01', '2026-02-01']);
      await expect(
        service.ledgerChangeWarning('user-1', '2026-03-01'),
      ).resolves.toBeUndefined();
    });
  });
});
