import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PortfolioService, PositionValuation } from './portfolio.service';
import {
  Operation,
  OperationType,
} from '../operations/entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { QuoteService } from '../market-data/quote.service';
import { inMemoryRepository } from '../common/testing/in-memory-repository.fake';

describe('PortfolioService', () => {
  let service: PortfolioService;
  let operationsRepo: { find: jest.Mock; createQueryBuilder: jest.Mock };
  let assetsRepo: { findOne: jest.Mock; find: jest.Mock };
  let custodiansRepo: { findOne: jest.Mock; find: jest.Mock };
  let quotes: { getQuotes: jest.Mock };
  let queryBuilder: {
    select: jest.Mock;
    addSelect: jest.Mock;
    where: jest.Mock;
    groupBy: jest.Mock;
    addGroupBy: jest.Mock;
    getRawMany: jest.Mock;
  };

  const userId = 1047;
  const asset = {
    id: 1014,
    userId,
    ticker: 'PETR4',
    class: AssetClass.ACAO,
  } as Asset;
  const custodian = { id: 1031, userId, name: 'XP' } as Custodian;

  const buyOp = (quantity: string, unitPrice: string): Operation =>
    ({
      id: 1037,
      userId,
      assetId: asset.id,
      custodianId: custodian.id,
      type: OperationType.BUY,
      operationDate: '2026-01-01',
      quantity: new Decimal(quantity),
      unitPrice: new Decimal(unitPrice),
      fees: null,
      splitRatioFrom: null,
      splitRatioTo: null,
      bonusQuantity: null,
      bonusCostValue: null,
      totalAmount: null,
      createdAt: new Date('2026-01-01'),
    }) as unknown as Operation;

  beforeEach(async () => {
    quotes = { getQuotes: jest.fn().mockResolvedValue(new Map()) };
    queryBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      addGroupBy: jest.fn().mockReturnThis(),
      getRawMany: jest
        .fn()
        .mockResolvedValue([{ assetId: asset.id, custodianId: custodian.id }]),
    };

    operationsRepo = {
      find: jest.fn().mockResolvedValue([buyOp('100', '10')]),
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };
    assetsRepo = {
      findOne: jest.fn().mockResolvedValue(asset),
      find: jest.fn().mockResolvedValue([asset]),
    };
    custodiansRepo = {
      findOne: jest.fn().mockResolvedValue(custodian),
      find: jest.fn().mockResolvedValue([custodian]),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PortfolioService,
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        { provide: QuoteService, useValue: quotes },
      ],
    }).compile();

    service = moduleRef.get(PortfolioService);
  });

  it('calcula a posição de um par asset+custodian', async () => {
    const position = await service.getPosition(userId, asset.id, custodian.id);

    expect(position.quantity.toString()).toBe('100');
    expect(position.avgPrice.toFixed(2)).toBe('10.00');
    expect(position.asset).toBe(asset);
    expect(position.custodian).toBe(custodian);
  });

  /**
   * O teste que havia aqui dizia "quando o ativo não existe PARA O
   * USUÁRIO" e mandava `assetsRepo.findOne` devolver null: o resultado era
   * do mock, não do filtro. Passaria igual com um service que consultasse
   * ativo alheio sem restrição.
   *
   * O bloco abaixo usa o fake que APLICA o `where`: o ativo e a corretora
   * do outro usuário existem na lista, e só o filtro decide. Mutação que
   * prova: tirar `userId` do `where` de `getPosition` derruba os dois
   * primeiros testes.
   */
  describe('isolamento por usuário', () => {
    const OUTRO = 2047;
    const ativoDoOutro = {
      id: 1015,
      userId: OUTRO,
      ticker: 'VALE3',
      class: AssetClass.ACAO,
    } as Asset;
    const corretoraDoOutro = {
      id: 1032,
      userId: OUTRO,
      name: 'Corretora do outro',
    } as Custodian;

    let isolado: PortfolioService;

    beforeEach(async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          PortfolioService,
          { provide: getRepositoryToken(Operation), useValue: operationsRepo },
          {
            provide: getRepositoryToken(Asset),
            useValue: inMemoryRepository<Asset>([asset, ativoDoOutro]),
          },
          {
            provide: getRepositoryToken(Custodian),
            useValue: inMemoryRepository<Custodian>([
              custodian,
              corretoraDoOutro,
            ]),
          },
          { provide: QuoteService, useValue: quotes },
        ],
      }).compile();
      isolado = moduleRef.get(PortfolioService);
    });

    it('404 ao pedir posição de ativo de outro usuário', async () => {
      await expect(
        isolado.getPosition(userId, ativoDoOutro.id, custodian.id),
      ).rejects.toThrow(NotFoundException);
    });

    it('404 ao pedir posição em corretora de outro usuário', async () => {
      await expect(
        isolado.getPosition(userId, asset.id, corretoraDoOutro.id),
      ).rejects.toThrow(NotFoundException);
    });

    it('encontra o próprio par — o filtro não é "recusa tudo"', async () => {
      await expect(
        isolado.getPosition(userId, asset.id, custodian.id),
      ).resolves.toMatchObject({ asset: { id: 1014 } });
    });
  });

  it('lista posições com quantidade > 0 por padrão', async () => {
    const positions = await service.listPositions(userId);

    expect(positions).toHaveLength(1);
    expect(positions[0].quantity.toString()).toBe('100');
  });

  it('exclui posições zeradas quando includeZero é falso', async () => {
    operationsRepo.find.mockResolvedValueOnce([]);

    const positions = await service.listPositions(userId, false);

    expect(positions).toHaveLength(0);
  });

  it('inclui posições zeradas quando includeZero é verdadeiro', async () => {
    operationsRepo.find.mockResolvedValueOnce([]);

    const positions = await service.listPositions(userId, true);

    expect(positions).toHaveLength(1);
    expect(positions[0].quantity.toString()).toBe('0');
  });

  /**
   * A regressão do Bloco 3f: uma corretora soft-deletada com operações
   * fazia `listPositions` responder 404 pela lista inteira, porque cada
   * par passava por `getPosition`, que exclui apagados e lança.
   */
  it('lista a posição de uma corretora soft-deletada em vez de estourar 404', async () => {
    const deletedCustodian = {
      ...custodian,
      deletedAt: new Date('2026-08-01'),
    } as Custodian;
    custodiansRepo.find.mockResolvedValue([deletedCustodian]);
    custodiansRepo.findOne.mockResolvedValue(null);

    const positions = await service.listPositions(userId);

    expect(positions).toHaveLength(1);
    expect(positions[0].custodian.deletedAt).not.toBeNull();
    expect(positions[0].quantity.toString()).toBe('100');
  });

  it('carrega ativo e corretora incluindo os apagados', async () => {
    await service.listPositions(userId);

    expect(assetsRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ withDeleted: true }),
    );
    expect(custodiansRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ withDeleted: true }),
    );
  });

  it('recusa posição órfã em vez de sumir com a linha', async () => {
    custodiansRepo.find.mockResolvedValue([]);

    await expect(service.listPositions(userId)).rejects.toThrow(/Posição órfã/);
  });

  it('não consulta cadastro nenhum quando não há operação', async () => {
    queryBuilder.getRawMany.mockResolvedValue([]);

    const positions = await service.listPositions(userId);

    expect(positions).toEqual([]);
    expect(assetsRepo.find).not.toHaveBeenCalled();
  });
  describe('preço de mercado na linha', () => {
    const cotacao = new Map([
      [
        'PETR4',
        {
          ticker: 'PETR4',
          price: new Decimal('42.70'),
          quotedAt: new Date('2026-08-27T20:05:53.000Z'),
          source: 'YAHOO_CHART',
        },
      ],
    ]);

    it('com cotação: marketValue = quantidade x preço, e a data do PREGÃO', async () => {
      quotes.getQuotes.mockResolvedValue(cotacao);

      const [p] = await service.listPositions(userId);

      expect(p.valuation).toBe(PositionValuation.MARKET);
      expect(p.marketPrice!.toFixed(2)).toBe('42.70');
      expect(p.marketValue!.toFixed(2)).toBe('4270.00'); // 100 x 42,70
      expect(p.priceAsOf).toBe('2026-08-27T20:05:53.000Z');
      expect(p.valuationReason).toBeNull();
    });

    it('SEM cotação: marketValue null, linha presente, razão declarada', async () => {
      // A posição é FATO DO LEDGER: existe porque houve compra. Sumir com
      // ela por falta de preço esconderia patrimônio, e zerá-la faria o
      // patrimônio encolher sem nada ter sido vendido.
      quotes.getQuotes.mockResolvedValue(new Map());

      const [p] = await service.listPositions(userId);

      expect(p).toBeDefined();
      expect(p.marketValue).toBeNull();
      expect(p.marketPrice).toBeNull();
      expect(p.priceAsOf).toBeNull();
      expect(p.valuation).toBe(PositionValuation.COST);
      expect(p.valuationReason).toMatch(/CUSTO DE AQUISIÇÃO/);
      // E o custo continua lá, intacto.
      expect(p.totalCost.toFixed(2)).toBe('1000.00');
    });

    it('cota a carteira inteira numa consulta só, não uma por par', async () => {
      // Uma por par bateria N vezes no provedor a cada carregamento de
      // tela, que é como se é bloqueado por um serviço gratuito.
      quotes.getQuotes.mockResolvedValue(cotacao);

      await service.listPositions(userId);

      expect(quotes.getQuotes).toHaveBeenCalledTimes(1);
    });
  });
  describe('suspeita de evento corporativo na linha', () => {
    const cotacaoDe = (preco: string) =>
      new Map([
        [
          'PETR4',
          {
            ticker: 'PETR4',
            price: new Decimal(preco),
            quotedAt: new Date('2026-08-27T20:05:53.000Z'),
            source: 'YAHOO_CHART',
          },
        ],
      ]);

    it('preço médio no DOBRO da cotação levanta a pergunta na linha', () => {
      quotes.getQuotes.mockResolvedValue(cotacaoDe('5.00'));

      return service.listPositions(userId).then((posicoes) => {
        // A posição da fixture é 100 cotas a 10,00. Com a cotação em
        // 5,00 a razão é 2 — a assinatura de um 1:2 não importado.
        expect(posicoes[0].corporateEventHint?.compatibleSplit).toBe('1:2');
        expect(posicoes[0].corporateEventHint?.question).toContain(
          'compatível com',
        );
      });
    });

    it('SEM cotação a suspeita é null — não há o que comparar', () => {
      quotes.getQuotes.mockResolvedValue(new Map());

      return service.listPositions(userId).then((posicoes) => {
        expect(posicoes[0].corporateEventHint).toBeNull();
        // E a linha continua lá, valorizada a custo.
        expect(posicoes[0].valuation).toBe(PositionValuation.COST);
      });
    });

    it('cotação normal não levanta suspeita nenhuma', () => {
      // TESTE PELO NEGATIVO: se qualquer preço acusasse, o aviso viraria
      // ruído que se aprende a ignorar.
      quotes.getQuotes.mockResolvedValue(cotacaoDe('11.50'));

      return service.listPositions(userId).then((posicoes) => {
        expect(posicoes[0].corporateEventHint).toBeNull();
      });
    });
  });
});
