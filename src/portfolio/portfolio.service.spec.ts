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

  /**
   * YIELD ON COST — quanto a posição PAGOU sobre o que custou.
   *
   * ⚠️ **O RELÓGIO É CONGELADO AQUI**, e não é zelo: a janela é derivada de
   * `new Date()`, então sem congelar estes testes passariam em setembro de
   * 2026 e amanheceriam vermelhos em outubro, com as datas dos fixtures
   * saindo da janela — o defeito que o front já pagou uma vez, catalogado no
   * CLAUDE.md dele. A suíte da API **não congela o relógio globalmente**, e
   * 75 arquivos citam datas de 2026: isto aqui é local, e o risco maior fica
   * declarado.
   */
  describe('yield on cost', () => {
    const HOJE = new Date('2026-09-09T12:00:00Z');

    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(HOJE);
    });
    afterEach(() => jest.useRealTimers());

    const compra = (date: string, quantity: string, unitPrice: string) =>
      ({
        ...buyOp(quantity, unitPrice),
        operationDate: date,
      }) as Operation;

    const provento = (type: OperationType, date: string, amount: string) =>
      ({
        ...buyOp('0', '0'),
        type,
        operationDate: date,
        quantity: null,
        unitPrice: null,
        totalAmount: new Decimal(amount),
      }) as unknown as Operation;

    const comOperacoes = async (ops: Operation[]) => {
      operationsRepo.find.mockResolvedValue(ops);
      const [p] = await service.listPositions(userId);
      return p;
    };

    it('a janela vai no payload, em TEXTO — a tela não escreve a dela', async () => {
      const p = await comOperacoes([
        compra('2025-01-10', '100', '50'),
        provento(OperationType.DIVIDEND, '2026-03-10', '240.00'),
      ]);

      expect(p.yieldOnCost!.windowLabel).toContain('setembro de 2025');
      expect(p.yieldOnCost!.windowLabel).toContain('agosto de 2026');
    });

    it('soma os proventos da janela e divide pelo custo atual', async () => {
      const p = await comOperacoes([
        compra('2025-01-10', '100', '50'), // custo 5.000
        provento(OperationType.DIVIDEND, '2026-03-10', '150.00'),
        provento(OperationType.DIVIDEND, '2026-06-10', '90.00'),
      ]);

      expect(p.yieldOnCost!.receivedTotal.toFixed(2)).toBe('240.00');
      expect(p.yieldOnCost!.percent!.toString()).toBe('4.8');
      expect(p.yieldOnCost!.refusedBecause).toBeNull();
    });

    it('⚠️ recorta por DATA-EX: provento fora da janela não entra', async () => {
      const p = await comOperacoes([
        compra('2024-01-10', '100', '50'),
        provento(OperationType.DIVIDEND, '2025-08-31', '999.00'),
        provento(OperationType.DIVIDEND, '2026-03-10', '240.00'),
      ]);

      expect(p.yieldOnCost!.receivedTotal.toFixed(2)).toBe('240.00');
    });

    /**
     * ⚠️ **A DECISÃO MAIS IMPORTANTE DESTE CAMPO.**
     *
     * `0,00%` não é um número apagado: é uma AFIRMAÇÃO sobre o papel, e o app
     * não sabe se a empresa não pagou ou se você não lançou.
     */
    it('⚠️ SEM provento lançado o campo é `null` — nunca zero', async () => {
      const p = await comOperacoes([compra('2025-01-10', '100', '50')]);

      expect(p.yieldOnCost).toBeNull();
    });

    it('e um provento FORA da janela também deixa o campo nulo', async () => {
      const p = await comOperacoes([
        compra('2024-01-10', '100', '50'),
        provento(OperationType.DIVIDEND, '2025-08-31', '999.00'),
      ]);

      expect(p.yieldOnCost).toBeNull();
    });

    it('POSIÇÃO MAIS NOVA que a janela: recusa a taxa, mantém o recebido', async () => {
      // Dois meses de proventos sobre o custo cheio sairia como taxa anual
      // subestimada, com cara de taxa anual.
      const p = await comOperacoes([
        compra('2026-07-01', '100', '50'),
        provento(OperationType.DIVIDEND, '2026-08-10', '50.00'),
      ]);

      expect(p.yieldOnCost!.receivedTotal.toFixed(2)).toBe('50.00');
      expect(p.yieldOnCost!.percent).toBeNull();
      expect(p.yieldOnCost!.refusedBecause).toContain('julho de 2026');
    });

    it('COMPROU MAIS no meio da janela: recusa a taxa, mantém o recebido', async () => {
      // Os proventos foram pagos sobre a posição de então; o denominador é a
      // de agora. Dividir um pelo outro seria taxa sobre duas posições.
      const p = await comOperacoes([
        compra('2024-01-10', '100', '50'), // 5.000
        provento(OperationType.DIVIDEND, '2026-03-10', '240.00'),
        compra('2026-04-01', '100', '60'), // vira 11.000
      ]);

      expect(p.yieldOnCost!.receivedTotal.toFixed(2)).toBe('240.00');
      expect(p.yieldOnCost!.percent).toBeNull();
      expect(p.yieldOnCost!.refusedBecause).toContain('R$ 5.000,00');
      expect(p.yieldOnCost!.refusedBecause).toContain('R$ 11.000,00');
    });

    it('comprar POUCO mais não recusa — o critério é mudança MATERIAL', async () => {
      // Sem isto o teste acima passaria com qualquer compra recusando, e a
      // régua não estaria sendo exercitada.
      const p = await comOperacoes([
        compra('2024-01-10', '100', '50'), // 5.000
        provento(OperationType.DIVIDEND, '2026-03-10', '240.00'),
        compra('2026-04-01', '10', '50'), // vira 5.500 — razão 0,909
      ]);

      expect(p.yieldOnCost!.percent).not.toBeNull();
    });

    /**
     * ⚠️ **O JCP ENTRA LÍQUIDO**, com os 15% já retidos, porque é isso que
     * `totalAmount` guarda. O mesmo pagamento bruto produz yields diferentes
     * conforme venha como dividendo ou como JCP — viés sistemático, sempre
     * para baixo.
     */
    it('a ressalva nomeia quanto veio de JCP, em REAIS', async () => {
      const p = await comOperacoes([
        compra('2025-01-10', '100', '50'),
        provento(OperationType.DIVIDEND, '2026-03-10', '160.00'),
        provento(OperationType.JCP, '2026-06-10', '80.00'),
      ]);

      // Não "parte pode ser JCP", que é ressalva vaga: o valor exato.
      expect(p.yieldOnCost!.doesNotAnswer).toContain('R$ 80,00');
      expect(p.yieldOnCost!.doesNotAnswer).toContain('R$ 240,00');
      expect(p.yieldOnCost!.doesNotAnswer).toMatch(/15%/);
    });

    it('sem JCP a frase não inventa a cláusula dele', async () => {
      const p = await comOperacoes([
        compra('2025-01-10', '100', '50'),
        provento(OperationType.DIVIDEND, '2026-03-10', '240.00'),
      ]);

      expect(p.yieldOnCost!.doesNotAnswer).not.toMatch(/JCP/);
      // Mas o vazamento do não lançado sai sempre: aqui ele é DIRETO — cada
      // provento não lançado desconta na razão exata dele.
      expect(p.yieldOnCost!.doesNotAnswer).toMatch(/não registrado|não lançou/);
    });

    it('a ressalva sai SEMPRE, inclusive com a taxa calculada', async () => {
      const p = await comOperacoes([
        compra('2025-01-10', '100', '50'),
        provento(OperationType.DIVIDEND, '2026-03-10', '240.00'),
      ]);

      expect(p.yieldOnCost!.percent).not.toBeNull();
      expect(p.yieldOnCost!.doesNotAnswer).toBeTruthy();
    });

    it('⚠️ ORDEM: posição nova vence a base de custo mudada', async () => {
      // As duas valem: comprou há dois meses E o custo mudou dentro da janela.
      // Vence a da idade, porque a outra diria "você comprou mais no meio"
      // para quem só comprou uma vez — conselho sobre um problema que não é o
      // dele.
      const p = await comOperacoes([
        compra('2026-07-01', '100', '50'),
        provento(OperationType.DIVIDEND, '2026-08-10', '50.00'),
      ]);

      expect(p.yieldOnCost!.refusedBecause).toContain('existe desde');
      expect(p.yieldOnCost!.refusedBecause).not.toContain('início da janela');
    });

    it('a taxa PASSA de 100 quando a posição já pagou mais do que custou', async () => {
      const p = await comOperacoes([
        compra('2020-01-10', '100', '1'), // custo 100
        provento(OperationType.DIVIDEND, '2026-03-10', '150.00'),
      ]);

      expect(p.yieldOnCost!.percent!.toString()).toBe('150');
    });
  });
});
