import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import { FixedIncomeService } from './fixed-income.service';
import {
  FixedIncomeApplication,
  FixedIncomeIndexType,
  FixedIncomePaperType,
  FixedIncomeRateMode,
  FixedIncomeStatus,
} from './entities/fixed-income-application.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { CdiSeriesService } from '../market-data/cdi-series.service';
import { cdiFixture } from '../market-data/cdi-series.fixture';
import { MarketIndexType } from '../market-data/entities/index-rate.entity';
import { SeriesCoverage } from '../market-data/market-data.types';

function coverage(businessDays: number, complete: boolean): SeriesCoverage {
  return {
    indexType: MarketIndexType.CDI,
    from: '2026-01-01',
    through: '2026-05-31',
    coveredThrough: complete ? '2026-05-31' : '2026-05-28',
    complete,
    businessDays,
    source: 'BCB_SGS_12',
    note: 'fixture',
  };
}

describe('FixedIncomeService', () => {
  let service: FixedIncomeService;
  let applicationsRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    softRemove: jest.Mock;
  };
  let custodiansRepo: { findOne: jest.Mock };
  let cdiSeries: { window: jest.Mock };

  const userId = 1047;
  const custodian = { id: 1031, userId, name: 'Banco X' } as Custodian;

  const activeApplication = {
    id: 1009,
    userId,
    custodianId: custodian.id,
    paperType: FixedIncomePaperType.CDB,
    indexType: FixedIncomeIndexType.PREFIXADO,
    rateMode: FixedIncomeRateMode.RESOLVED,
    contractedRate: new Decimal('12.00'),
    indexPercentage: null,
    principal: new Decimal('10000.00'),
    applicationDate: '2026-01-01',
    status: FixedIncomeStatus.ATIVA,
    redemptionDate: null,
    grossRedemptionValue: null,
    iofWithheld: null,
    irWithheld: null,
    netRedemptionValue: null,
  } as unknown as FixedIncomeApplication;

  beforeEach(async () => {
    applicationsRepo = {
      create: jest.fn(
        (data: Partial<FixedIncomeApplication>) =>
          data as FixedIncomeApplication,
      ),
      save: jest.fn((data: FixedIncomeApplication) =>
        Promise.resolve({ ...data, id: data.id ?? 'app-new' }),
      ),
      find: jest.fn(),
      findOne: jest.fn(),
      softRemove: jest.fn(),
    };
    custodiansRepo = { findOne: jest.fn().mockResolvedValue(custodian) };
    cdiSeries = {
      window: jest.fn().mockResolvedValue({
        rates: cdiFixture('2026-01-01', 105),
        coverage: coverage(105, true),
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        FixedIncomeService,
        {
          provide: getRepositoryToken(FixedIncomeApplication),
          useValue: applicationsRepo,
        },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        { provide: CdiSeriesService, useValue: cdiSeries },
      ],
    }).compile();

    service = moduleRef.get(FixedIncomeService);
  });

  it('cria uma aplicação com status ATIVA', async () => {
    const result = await service.create(userId, {
      custodianId: custodian.id,
      paperType: FixedIncomePaperType.CDB,
      indexType: FixedIncomeIndexType.PREFIXADO,
      contractedRate: '12.00',
      principal: '10000.00',
      applicationDate: '2026-01-01',
    });

    expect(result.status).toBe(FixedIncomeStatus.ATIVA);
    expect(result.principal.toFixed(2)).toBe('10000.00');
  });

  it('rejeita corretora inexistente para o usuário', async () => {
    custodiansRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.create(userId, {
        custodianId: 1035,
        paperType: FixedIncomePaperType.CDB,
        indexType: FixedIncomeIndexType.PREFIXADO,
        contractedRate: '12.00',
        principal: '10000.00',
        applicationDate: '2026-01-01',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('simula o resgate sem persistir nada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce(activeApplication);

    const result = await service.simulateRedemption(
      activeApplication.id,
      userId,
      { redemptionDate: '2026-06-01' },
    );

    expect(result.grossValue.greaterThan(10000)).toBe(true);
    expect(applicationsRepo.save).not.toHaveBeenCalled();
  });

  it('recusa simular resgate de aplicação já resgatada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({
      ...activeApplication,
      status: FixedIncomeStatus.RESGATADA,
      redemptionDate: '2026-08-18',
    });

    await expect(
      service.simulateRedemption(activeApplication.id, userId, {
        redemptionDate: '2026-09-01',
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'Esta aplicação já foi resgatada em 2026-08-18 e está encerrada: ' +
          'não é possível simular resgate.',
      ),
    );
  });

  it('registra o resgate: muda status e grava os valores calculados', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({ ...activeApplication });

    const result = await service.redeem(activeApplication.id, userId, {
      redemptionDate: '2026-06-01',
    });

    expect(result.status).toBe(FixedIncomeStatus.RESGATADA);
    expect(result.redemptionDate).toBe('2026-06-01');
    expect(result.netRedemptionValue).not.toBeNull();
    expect(applicationsRepo.save).toHaveBeenCalled();
  });

  it('bloqueia resgatar uma aplicação já resgatada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({
      ...activeApplication,
      status: FixedIncomeStatus.RESGATADA,
    });

    await expect(
      service.redeem(activeApplication.id, userId, {
        redemptionDate: '2026-06-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejeita data de resgate anterior ou igual à data de aplicação', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({ ...activeApplication });

    await expect(
      service.redeem(activeApplication.id, userId, {
        redemptionDate: '2026-01-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('bloqueia exclusão de aplicação já resgatada', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce({
      ...activeApplication,
      status: FixedIncomeStatus.RESGATADA,
    });

    await expect(service.remove(activeApplication.id, userId)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('exclui a aplicação carregada, e não por critério (validação e hooks de entidade)', async () => {
    applicationsRepo.findOne.mockResolvedValueOnce(activeApplication);

    await service.remove(activeApplication.id, userId);

    expect(applicationsRepo.softRemove).toHaveBeenCalledWith(activeApplication);
  });
  describe('a forma do par (rateMode, taxa)', () => {
    const base = {
      custodianId: 1031,
      paperType: FixedIncomePaperType.CDB,
      principal: '10000.00',
      applicationDate: '2026-01-01',
    };

    it('rateMode ausente cai em RESOLVED — nenhum campo novo virou obrigatório', async () => {
      // É o que mantém o aloca-web no ar cadastrando exatamente como antes.
      const result = await service.create(userId, {
        ...base,
        indexType: FixedIncomeIndexType.PREFIXADO,
        contractedRate: '12.00',
      });

      expect(result.rateMode).toBe(FixedIncomeRateMode.RESOLVED);
      expect(result.indexPercentage).toBeNull();
    });

    it('cria INDEXED com o percentual do indexador, sem taxa efetiva', async () => {
      const result = await service.create(userId, {
        ...base,
        indexType: FixedIncomeIndexType.CDI,
        rateMode: FixedIncomeRateMode.INDEXED,
        indexPercentage: '115',
      });

      expect(result.rateMode).toBe(FixedIncomeRateMode.INDEXED);
      expect(result.indexPercentage!.toFixed(2)).toBe('115.00');
      // A taxa efetiva NÃO é derivada e gravada: ela depende do período, e
      // congelá-la no cadastro seria voltar ao problema que esta feature
      // existe para resolver.
      expect(result.contractedRate).toBeNull();
    });

    it('recusa RESOLVED sem contractedRate, dizendo o que fazer', async () => {
      await expect(
        service.create(userId, {
          ...base,
          indexType: FixedIncomeIndexType.PREFIXADO,
        }),
      ).rejects.toThrow(/taxa é a efetiva anualizada, e ela é obrigatória/);
    });

    it('recusa INDEXED sem indexPercentage', async () => {
      await expect(
        service.create(userId, {
          ...base,
          indexType: FixedIncomeIndexType.CDI,
          rateMode: FixedIncomeRateMode.INDEXED,
        }),
      ).rejects.toThrow(
        /taxa é um percentual do indexador, e ele é obrigatório/,
      );
    });

    it('recusa os dois campos juntos, em vez de ignorar um em silêncio', async () => {
      await expect(
        service.create(userId, {
          ...base,
          indexType: FixedIncomeIndexType.CDI,
          rateMode: FixedIncomeRateMode.INDEXED,
          indexPercentage: '115',
          contractedRate: '13.65',
        }),
      ).rejects.toThrow(
        /taxa efetiva não vale quando o contrato é um percentual/,
      );

      await expect(
        service.create(userId, {
          ...base,
          indexType: FixedIncomeIndexType.PREFIXADO,
          contractedRate: '13.65',
          indexPercentage: '115',
        }),
      ).rejects.toThrow(
        /percentual do indexador só vale quando a taxa foi contratada/,
      );
    });

    it('recusa INDEXED em indexador que não é CDI, apontando a saída', async () => {
      // IPCA ficou fora do escopo por ter defasagem de publicação e regra
      // de pro-rata próprias. A recusa diz isso e manda usar RESOLVED.
      await expect(
        service.create(userId, {
          ...base,
          indexType: FixedIncomeIndexType.IPCA,
          rateMode: FixedIncomeRateMode.INDEXED,
          indexPercentage: '100',
        }),
      ).rejects.toThrow(/só está disponível para o\s+CDI/);
    });
  });

  describe('resgate de aplicação indexada ao CDI', () => {
    const indexedApplication = {
      ...activeApplication,
      id: 1011,
      indexType: FixedIncomeIndexType.CDI,
      rateMode: FixedIncomeRateMode.INDEXED,
      contractedRate: null,
      indexPercentage: new Decimal('115'),
    } as unknown as FixedIncomeApplication;

    it('pede a série no intervalo SEMIABERTO: até a VÉSPERA do resgate', async () => {
      // O dia do resgate não acresce. Se acrescesse, o dia de emenda entre
      // dois períodos renderia duas vezes.
      applicationsRepo.findOne.mockResolvedValueOnce(indexedApplication);

      await service.simulateRedemption(indexedApplication.id, userId, {
        redemptionDate: '2026-06-01',
      });

      expect(cdiSeries.window).toHaveBeenCalledWith('2026-01-01', '2026-05-31');
    });

    it('simular ACEITA cobertura incompleta e declara até onde foi', async () => {
      applicationsRepo.findOne.mockResolvedValueOnce(indexedApplication);
      cdiSeries.window.mockResolvedValueOnce({
        rates: cdiFixture('2026-01-01', 103),
        coverage: coverage(103, false),
      });

      const result = await service.simulateRedemption(
        indexedApplication.id,
        userId,
        { redemptionDate: '2026-06-01' },
      );

      expect(result.coverage!.complete).toBe(false);
      expect(result.coverage!.coveredThrough).toBe('2026-05-28');
      // Não virou zero: rendeu o que a série cobriu.
      expect(result.grossYield.greaterThan(0)).toBe(true);
      expect(applicationsRepo.save).not.toHaveBeenCalled();
    });

    it('RESGATAR com cobertura incompleta é recusado com 409 e não grava nada', async () => {
      // O resgate persiste valores finais: gravar um número que se sabe
      // curto o congela errado para sempre.
      applicationsRepo.findOne.mockResolvedValueOnce({ ...indexedApplication });
      cdiSeries.window.mockResolvedValueOnce({
        rates: cdiFixture('2026-01-01', 103),
        coverage: coverage(103, false),
      });

      await expect(
        service.redeem(indexedApplication.id, userId, {
          redemptionDate: '2026-06-01',
        }),
      ).rejects.toThrow(ConflictException);

      expect(applicationsRepo.save).not.toHaveBeenCalled();
    });

    it('resgata normalmente com a série completa', async () => {
      applicationsRepo.findOne.mockResolvedValueOnce({ ...indexedApplication });

      const result = await service.redeem(indexedApplication.id, userId, {
        redemptionDate: '2026-06-01',
      });

      expect(result.status).toBe(FixedIncomeStatus.RESGATADA);
      expect(result.grossRedemptionValue!.greaterThan(10000)).toBe(true);
    });

    it('aplicação de taxa resolvida NÃO consulta a série', async () => {
      // A coexistência é o ponto: quem já estava cadastrado continua
      // calculando exatamente como antes, sem depender do Banco Central.
      applicationsRepo.findOne.mockResolvedValueOnce(activeApplication);

      await service.simulateRedemption(activeApplication.id, userId, {
        redemptionDate: '2026-06-01',
      });

      expect(cdiSeries.window).not.toHaveBeenCalled();
    });
  });
});
