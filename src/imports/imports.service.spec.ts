import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import Decimal from 'decimal.js';
import { ImportsService, UploadedCsv } from './imports.service';
import { ImportBatch } from './entities/import-batch.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import {
  Operation,
  OperationType,
} from '../operations/entities/operation.entity';

const CSV = [
  'Data do Negócio;Tipo de Movimentação;Mercado;Instituição;Código de Negociação;Quantidade;Preço',
  '05/01/2026;Compra;Mercado à Vista;XP INVESTIMENTOS;PETR4;100;34,90',
  '06/01/2026;Compra;Mercado Fracionário;XP INVESTIMENTOS;PETR4F;7;35,10',
  '10/02/2026;Venda;Mercado à Vista;XP INVESTIMENTOS;PETR4;50;40,00',
].join('\n');

const file = (content = CSV, name = 'negociacao.csv'): UploadedCsv => ({
  originalname: name,
  buffer: Buffer.from(content, 'utf8'),
});

describe('ImportsService', () => {
  let service: ImportsService;
  let batchesRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let assetsRepo: {
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    softRemove: jest.Mock;
  };
  let custodiansRepo: {
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    softRemove: jest.Mock;
  };
  let operationsRepo: {
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    count: jest.Mock;
    softRemove: jest.Mock;
  };
  let dataSource: { transaction: jest.Mock };

  const userId = 'user-1';

  beforeEach(async () => {
    let seq = 0;
    const makeRepo = () => ({
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((data: unknown) => data),
      save: jest.fn((data: unknown) =>
        Promise.resolve(
          Array.isArray(data)
            ? data
            : { id: `id-${++seq}`, ...(data as Record<string, unknown>) },
        ),
      ),
      softRemove: jest.fn(),
    });

    batchesRepo = makeRepo();
    assetsRepo = makeRepo();
    custodiansRepo = makeRepo();
    operationsRepo = makeRepo();

    const manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === ImportBatch) return batchesRepo;
        if (entity === Asset) return assetsRepo;
        if (entity === Custodian) return custodiansRepo;
        return operationsRepo;
      }),
    };
    dataSource = {
      transaction: jest.fn((cb: (m: typeof manager) => Promise<unknown>) =>
        cb(manager),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ImportsService,
        { provide: getRepositoryToken(ImportBatch), useValue: batchesRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = moduleRef.get(ImportsService);
  });

  describe('preview', () => {
    it('lê os negócios e unifica o fracionário', async () => {
      const preview = await service.preview(userId, file(), {});

      expect(preview.rowCount).toBe(3);
      expect(preview.importable).toBe(3);
      // PETR4F virou PETR4: um ativo só, uma posição só.
      expect(preview.newAssets.map((a) => a.ticker)).toEqual(['PETR4']);
      expect(preview.newCustodians.map((c) => c.name)).toEqual([
        'XP INVESTIMENTOS',
      ]);
    });

    it('faz a conferência de posição, que é o ponto do preview', async () => {
      const preview = await service.preview(userId, file(), {});

      // 100 a 34,90 + 7 a 35,10 = 107 a 34,913...; a venda de 50 não muda
      // o preço médio das remanescentes.
      const [position] = preview.positions;
      expect(position.ticker).toBe('PETR4');
      expect(position.quantity.toFixed(0)).toBe('57');
      expect(position.avgPrice.toFixed(4)).toBe('34.9131');
      expect(position.hadPreviousPosition).toBe(false);
    });

    it('avisa SEMPRE sobre eventos corporativos e corretagem', async () => {
      const preview = await service.preview(userId, file(), {});

      expect(
        preview.warnings.some((w) => w.includes('EVENTOS CORPORATIVOS')),
      ).toBe(true);
      // Sem noteCosts, todos os negócios ficam sem taxa e o preço médio
      // nasce subestimado — mesmo tipo de erro pequeno e cumulativo.
      expect(
        preview.warnings.some((w) => w.includes('NENHUM NEGÓCIO TEM TAXA')),
      ).toBe(true);
      expect(preview.tradesWithoutFees).toBe(3);
    });

    it('rejeita linha inválida sem derrubar o lote', async () => {
      const preview = await service.preview(
        userId,
        file(
          [
            'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço',
            '05/01/2026;Compra;XP;PETR4;100;34,90',
            'sem data;Compra;XP;PETR4;100;34,90',
            '07/01/2026;Doação;XP;PETR4;100;34,90',
            '08/01/2026;Compra;XP;PETR4;0;34,90',
          ].join('\n'),
        ),
        {},
      );

      expect(preview.importable).toBe(1);
      expect(preview.rejected).toHaveLength(3);
      expect(preview.rejected[0].reason).toContain('data inválida');
      expect(preview.rejected[1].reason).toContain('tipo de movimentação');
      expect(preview.rejected[2].reason).toContain('quantidade inválida');
    });

    it('devolve os cabeçalhos quando não identifica as colunas', async () => {
      await expect(
        service.preview(userId, file('Coluna 1;Coluna 2\n1;2'), {}),
      ).rejects.toMatchObject({
        response: {
          missingFields: expect.arrayContaining(['date', 'ticker']) as string[],
          headers: ['Coluna 1', 'Coluna 2'],
        },
      });
    });

    it('aceita mapeamento manual quando a detecção falha', async () => {
      const preview = await service.preview(
        userId,
        file(
          'Quando;O quê;Qto;Por quanto;C ou V\n05/01/2026;PETR4;100;34,90;C',
        ),
        {
          columnMapping: {
            date: 'Quando',
            ticker: 'O quê',
            quantity: 'Qto',
            unitPrice: 'Por quanto',
            side: 'C ou V',
          },
        },
      );

      expect(preview.importable).toBe(1);
      // Sem coluna de mercado nem de instituição, os dois avisos extras.
      expect(preview.warnings.some((w) => w.includes('MERCADO'))).toBe(true);
      expect(preview.warnings.some((w) => w.includes('INSTITUIÇÃO'))).toBe(
        true,
      );
    });

    it('recusa o mesmo arquivo já importado num lote ativo', async () => {
      batchesRepo.findOne.mockResolvedValueOnce({
        id: 'batch-1',
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
      });

      await expect(service.preview(userId, file(), {})).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('duplicatas por linha', () => {
    const asset = {
      id: 'asset-1',
      userId,
      ticker: 'PETR4',
      class: AssetClass.ACAO,
    } as Asset;
    const custodian = {
      id: 'cust-1',
      userId,
      name: 'XP INVESTIMENTOS',
    } as Custodian;

    const jaNoLedger = (times: number) =>
      Array.from({ length: times }, (_, i) => ({
        id: `op-${i}`,
        userId,
        assetId: asset.id,
        custodianId: custodian.id,
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: new Decimal('100'),
        unitPrice: new Decimal('34.90'),
        createdAt: new Date('2026-01-05T10:00:00.000Z'),
      })) as Operation[];

    beforeEach(() => {
      assetsRepo.find.mockResolvedValue([asset]);
      custodiansRepo.find.mockResolvedValue([custodian]);
    });

    it('ignora o negócio que já existe no ledger', async () => {
      operationsRepo.find.mockResolvedValue(jaNoLedger(1));

      const preview = await service.preview(userId, file(), {});

      expect(preview.duplicates).toBe(1);
      expect(preview.importable).toBe(2);
    });

    it('conta MULTIPLICIDADE: duas linhas iguais e uma no banco importam uma', async () => {
      // Dois negócios idênticos no mesmo dia são dois negócios de
      // verdade; colapsá-los perderia um.
      operationsRepo.find.mockResolvedValue(jaNoLedger(1));

      const preview = await service.preview(
        userId,
        file(
          [
            'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço',
            '05/01/2026;Compra;XP INVESTIMENTOS;PETR4;100;34,90',
            '05/01/2026;Compra;XP INVESTIMENTOS;PETR4;100;34,90',
          ].join('\n'),
        ),
        {},
      );

      expect(preview.duplicates).toBe(1);
      expect(preview.importable).toBe(1);
    });
  });

  describe('confirm', () => {
    const hashDo = async () =>
      (await service.preview(userId, file(), {})).fileHash;

    it('exige a confirmação dos avisos', async () => {
      const fileHash = await hashDo();

      await expect(
        service.confirm(userId, file(), {
          fileHash,
          acknowledgedWarnings: false,
        }),
      ).rejects.toThrow(/acknowledgedWarnings/);
    });

    it('recusa cashAccountId: importação não movimenta caixa', async () => {
      // O saldo inicial da conta já embute o efeito das compras passadas;
      // debitá-las de novo tiraria o mesmo dinheiro duas vezes.
      await expect(
        service.confirm(userId, file(), {
          fileHash: 'x'.repeat(64),
          acknowledgedWarnings: true,
          cashAccountId: 'acc-1',
        }),
      ).rejects.toThrow(/duas vezes/);
    });

    it('recusa arquivo diferente do que foi conferido', async () => {
      await expect(
        service.confirm(userId, file(), {
          fileHash: 'a'.repeat(64),
          acknowledgedWarnings: true,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('grava lote, cadastros e operações na MESMA transação', async () => {
      const fileHash = await hashDo();

      const result = await service.confirm(userId, file(), {
        fileHash,
        acknowledgedWarnings: true,
      });

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(result.operationCount).toBe(3);
      expect(result.createdAssets).toEqual(['PETR4']);

      // Toda operação sai marcada com o lote — é o que permite desfazer.
      const saved = (operationsRepo.save.mock.calls as Operation[][][])[0][0];
      expect(saved.every((op) => op.importBatchId === result.batchId)).toBe(
        true,
      );
      // E sem taxa, porque o arquivo não traz corretagem.
      expect(saved.every((op) => op.fees === null)).toBe(true);
    });

    it('marca o ativo e a corretora criados com o lote', async () => {
      const fileHash = await hashDo();

      const result = await service.confirm(userId, file(), {
        fileHash,
        acknowledgedWarnings: true,
      });

      // Mapeamento errado inventa cadastro: sem a marca, desfazer
      // deixaria lixo permanente no catálogo.
      const asset = (assetsRepo.save.mock.calls as Asset[][])[0][0];
      const custodian = (custodiansRepo.save.mock.calls as Custodian[][])[0][0];
      expect(asset.importBatchId).toBe(result.batchId);
      expect(custodian.importBatchId).toBe(result.batchId);
    });

    it('recusa quando não há nada novo para importar', async () => {
      const fileHash = await hashDo();
      assetsRepo.find.mockResolvedValue([
        { id: 'asset-1', userId, ticker: 'PETR4' } as Asset,
      ]);
      custodiansRepo.find.mockResolvedValue([
        { id: 'cust-1', userId, name: 'XP INVESTIMENTOS' } as Custodian,
      ]);
      operationsRepo.find.mockResolvedValue([
        {
          id: 'op-1',
          userId,
          assetId: 'asset-1',
          custodianId: 'cust-1',
          type: OperationType.BUY,
          operationDate: '2026-01-05',
          quantity: new Decimal('100'),
          unitPrice: new Decimal('34.90'),
          createdAt: new Date('2026-01-05T10:00:00.000Z'),
        },
        {
          id: 'op-2',
          userId,
          assetId: 'asset-1',
          custodianId: 'cust-1',
          type: OperationType.BUY,
          operationDate: '2026-01-06',
          quantity: new Decimal('7'),
          unitPrice: new Decimal('35.10'),
          createdAt: new Date('2026-01-05T10:00:00.000Z'),
        },
        {
          id: 'op-3',
          userId,
          assetId: 'asset-1',
          custodianId: 'cust-1',
          type: OperationType.SELL,
          operationDate: '2026-02-10',
          quantity: new Decimal('50'),
          unitPrice: new Decimal('40.00'),
          createdAt: new Date('2026-01-05T10:00:00.000Z'),
        },
      ] as Operation[]);

      await expect(
        service.confirm(userId, file(), {
          fileHash,
          acknowledgedWarnings: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('desfazer', () => {
    // Objeto novo por teste: o service marca `undoneAt` na instância, e um
    // fixture compartilhado faria o segundo teste ver o lote já desfeito.
    const novoLote = () =>
      ({ id: 'batch-1', userId, undoneAt: null }) as ImportBatch;

    it('remove operações e os cadastros que o lote criou', async () => {
      const batch = novoLote();
      batchesRepo.findOne.mockResolvedValue(batch);
      const imported = [
        {
          id: 'op-1',
          userId,
          assetId: 'asset-1',
          custodianId: 'cust-1',
          type: OperationType.BUY,
          operationDate: '2026-01-05',
          quantity: new Decimal('100'),
          unitPrice: new Decimal('34.90'),
          createdAt: new Date('2026-01-05T10:00:00.000Z'),
        },
      ] as Operation[];
      operationsRepo.find.mockResolvedValue(imported);
      assetsRepo.find.mockResolvedValue([{ id: 'asset-1' } as Asset]);
      custodiansRepo.find.mockResolvedValue([{ id: 'cust-1' } as Custodian]);
      operationsRepo.count.mockResolvedValue(0);

      await service.undo('batch-1', userId);

      expect(operationsRepo.softRemove).toHaveBeenCalledWith(imported);
      expect(assetsRepo.softRemove).toHaveBeenCalled();
      expect(custodiansRepo.softRemove).toHaveBeenCalled();
      expect(batch.undoneAt).toBeInstanceOf(Date);
    });

    it('mantém o cadastro que passou a ser usado à mão', async () => {
      batchesRepo.findOne.mockResolvedValue(novoLote());
      operationsRepo.find.mockResolvedValue([]);
      assetsRepo.find.mockResolvedValue([{ id: 'asset-1' } as Asset]);
      custodiansRepo.find.mockResolvedValue([]);
      operationsRepo.count.mockResolvedValue(2); // ainda referenciado

      await service.undo('batch-1', userId);

      expect(assetsRepo.softRemove).not.toHaveBeenCalled();
    });

    it('recusa quando desfazer deixaria venda sem custódia', async () => {
      batchesRepo.findOne.mockResolvedValue(novoLote());
      const compraImportada = {
        id: 'op-import',
        userId,
        assetId: 'asset-1',
        custodianId: 'cust-1',
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: new Decimal('100'),
        unitPrice: new Decimal('34.90'),
        createdAt: new Date('2026-01-05T10:00:00.000Z'),
      } as Operation;
      const vendaManual = {
        id: 'op-manual',
        userId,
        assetId: 'asset-1',
        custodianId: 'cust-1',
        type: OperationType.SELL,
        operationDate: '2026-03-01',
        quantity: new Decimal('100'),
        unitPrice: new Decimal('40.00'),
        createdAt: new Date('2026-03-01T10:00:00.000Z'),
      } as Operation;

      operationsRepo.find
        .mockResolvedValueOnce([compraImportada])
        .mockResolvedValueOnce([compraImportada, vendaManual]);

      // Sem esta recusa, calculatePosition passaria a estourar em TODA
      // leitura de portfólio e de apuração, com a causa três passos atrás.
      await expect(service.undo('batch-1', userId)).rejects.toThrow(
        ConflictException,
      );
      expect(operationsRepo.softRemove).not.toHaveBeenCalled();
    });
  });
  describe('taxas: custo da nota rateado', () => {
    const comNota = (total = '9.90') => ({
      noteCosts: [{ date: '2026-01-05', total }],
    });

    it('rateia o total da nota entre os negócios do pregão', async () => {
      const preview = await service.preview(userId, file(), comNota());

      // Só um negócio em 05/01: a nota inteira vai para ele.
      const [primeiro] = preview.trades;
      expect(primeiro.date).toBe('2026-01-05');
      expect(primeiro.fees).toBe('9.90');
      expect(preview.noteCosts[0].allocated).toBe('9.90');
      expect(preview.noteCosts[0].tradeCount).toBe(1);
    });

    it('a taxa entra no preço médio da CONFERÊNCIA', async () => {
      const semNota = await service.preview(userId, file(), {});
      const comTaxa = await service.preview(userId, file(), comNota('100.00'));

      // É o preço médio com taxa que vai ser comparado com o extrato da
      // corretora — se a conferência ignorasse as taxas, o número
      // conferido não seria o número gravado.
      expect(
        comTaxa.positions[0].avgPrice.greaterThan(
          semNota.positions[0].avgPrice,
        ),
      ).toBe(true);
    });

    it('divide proporcionalmente quando o pregão tem vários negócios', async () => {
      const preview = await service.preview(
        userId,
        file(
          [
            'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço',
            '05/01/2026;Compra;XP;PETR4;100;10,00',
            '05/01/2026;Compra;XP;VALE3;100;30,00',
          ].join('\n'),
        ),
        { noteCosts: [{ date: '2026-01-05', total: '20.00' }] },
      );

      // 1.000 e 3.000 -> 25% e 75% da nota.
      expect(preview.trades.map((t) => t.fees)).toEqual(['5.00', '15.00']);
    });

    it('erra alto quando a nota não casa com negócio nenhum', async () => {
      // Data ou corretora digitada errado: passar batido deixaria o custo
      // daquele pregão de fora sem ninguém notar.
      await expect(
        service.preview(userId, file(), {
          noteCosts: [{ date: '2026-07-01', total: '9.90' }],
        }),
      ).rejects.toThrow(/não corresponde a nenhum negócio/);
    });

    it('recusa nota junto com coluna de taxas mapeada', async () => {
      // As duas fontes somariam a taxa duas vezes.
      await expect(
        service.preview(
          userId,
          file(
            [
              'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço;Taxas',
              '05/01/2026;Compra;XP;PETR4;100;34,90;9,90',
            ].join('\n'),
          ),
          { noteCosts: [{ date: '2026-01-05', total: '9.90' }] },
        ),
      ).rejects.toThrow(/duas vezes/);
    });

    it('usa a coluna de taxas quando o arquivo traz uma', async () => {
      const preview = await service.preview(
        userId,
        file(
          [
            'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço;Corretagem',
            '05/01/2026;Compra;XP;PETR4;100;34,90;9,90',
          ].join('\n'),
        ),
        {},
      );

      expect(preview.columnMapping.fees).toBe('Corretagem');
      expect(preview.trades[0].fees).toBe('9.90');
      expect(preview.tradesWithoutFees).toBe(0);
      expect(preview.warnings.some((w) => w.includes('SEM TAXA'))).toBe(false);
    });

    it('avisa quando só PARTE dos pregões tem nota', async () => {
      const preview = await service.preview(userId, file(), comNota());

      expect(preview.tradesWithoutFees).toBe(2);
      expect(preview.warnings.some((w) => w.includes('2 de 3 negócios'))).toBe(
        true,
      );
    });

    it('grava a taxa rateada na operação', async () => {
      const { fileHash } = await service.preview(userId, file(), comNota());

      const result = await service.confirm(userId, file(), {
        ...comNota(),
        fileHash,
        acknowledgedWarnings: true,
      });

      const saved = (operationsRepo.save.mock.calls as Operation[][][])[0][0];
      const primeiro = saved.find((op) => op.operationDate === '2026-01-05');
      expect(primeiro?.fees?.toFixed(2)).toBe('9.90');
      expect(result.noteCosts[0].total).toBe('9.90');
    });
  });

  describe('limites de tamanho', () => {
    it('recusa arquivo com mais linhas que o teto', async () => {
      const header =
        'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço';
      const linhas = Array.from(
        { length: 10_001 },
        () => '05/01/2026;Compra;XP;PETR4;1;10,00',
      );

      await expect(
        service.preview(userId, file([header, ...linhas].join('\n')), {}),
      ).rejects.toThrow(/limite é 10000/);
    });

    it('trunca os negócios ecoados, mas nunca a contagem', async () => {
      const header =
        'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço';
      const linhas = Array.from(
        { length: 600 },
        (_, i) => `05/01/2026;Compra;XP;PETR4;${i + 1};10,00`,
      );

      const preview = await service.preview(
        userId,
        file([header, ...linhas].join('\n')),
        {},
      );

      // Quem chamou já tem o arquivo; a resposta carrega a conferência e
      // os problemas, não 600 linhas.
      expect(preview.trades).toHaveLength(500);
      expect(preview.tradesTruncated).toBe(true);
      expect(preview.rowCount).toBe(600);
      expect(preview.importable).toBe(600);
    });

    it('trunca as rejeitadas com a contagem completa', async () => {
      const header =
        'Data do Negócio;Tipo de Movimentação;Instituição;Código de Negociação;Quantidade;Preço';
      const linhas = Array.from(
        { length: 150 },
        () => 'data errada;Compra;XP;PETR4;1;10,00',
      );

      const preview = await service.preview(
        userId,
        file([header, ...linhas].join('\n')),
        {},
      );

      // O pior caso é justamente o mapeamento errado, em que TODA linha
      // é rejeitada.
      expect(preview.rejected).toHaveLength(100);
      expect(preview.rejectedCount).toBe(150);
      expect(preview.rejectedTruncated).toBe(true);
    });
  });
});
