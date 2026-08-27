import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import Decimal from 'decimal.js';
import { TaxService } from './tax.service';
import {
  TaxAssetClass,
  TaxModality,
  TaxMonthlyAssessment,
} from './entities/tax-monthly-assessment.entity';
import {
  Operation,
  OperationType,
} from '../operations/entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';

let opCounter = 0;

function op(partial: Partial<Operation> & { type: OperationType }): Operation {
  opCounter += 1;
  return {
    id: `op-${opCounter}`,
    userId: 1047,
    custodianId: 1031,
    quantity: null,
    unitPrice: null,
    fees: null,
    splitRatioFrom: null,
    splitRatioTo: null,
    bonusQuantity: null,
    bonusCostValue: null,
    totalAmount: null,
    notes: null,
    createdAt: new Date(2026, 0, 1, 0, 0, opCounter),
    updatedAt: new Date(2026, 0, 1),
    deletedAt: null,
    ...partial,
  } as Operation;
}

const dec = (v: string) => new Decimal(v);

describe('TaxService (isolamento entre classes fiscais)', () => {
  let service: TaxService;
  let assessmentsRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    upsert: jest.Mock;
    remove: jest.Mock;
  };
  let assetsRepo: { find: jest.Mock };
  let operationsRepo: { find: jest.Mock };

  const userId = 1047;
  const stockAsset = {
    id: 1018,
    userId,
    class: AssetClass.ACAO,
  } as Asset;
  const cryptoAsset = {
    id: 1017,
    userId,
    class: AssetClass.CRIPTO,
  } as Asset;

  let savedRows: TaxMonthlyAssessment[];

  beforeEach(async () => {
    opCounter = 0;
    savedRows = [];

    assessmentsRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest
        .fn()
        .mockImplementation(
          ({ where }: { where: { assetClass: TaxAssetClass } }) =>
            Promise.resolve(
              savedRows.filter((r) => r.assetClass === where.assetClass),
            ),
        ),
      create: jest.fn(
        (data: Partial<TaxMonthlyAssessment>) => data as TaxMonthlyAssessment,
      ),
      save: jest.fn((data: TaxMonthlyAssessment) => {
        const row = { ...data, id: data.id ?? savedRows.length + 1 };
        savedRows.push(row);
        return Promise.resolve(row);
      }),
      // O fake do `upsert` APLICA o conflito: grava por cima quando a
      // chave já existe, em vez de empilhar linha duplicada. Um fake que
      // só empurrasse no array esconderia justamente o comportamento que
      // o upsert existe para dar.
      upsert: jest.fn((data: TaxMonthlyAssessment) => {
        const i = savedRows.findIndex(
          (r) =>
            r.userId === data.userId &&
            r.assetClass === data.assetClass &&
            r.referenceMonth === data.referenceMonth &&
            r.modality === data.modality,
        );
        if (i >= 0) savedRows[i] = { ...savedRows[i], ...data };
        else savedRows.push({ ...data, id: savedRows.length + 1 });
        return Promise.resolve({});
      }),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    // recalculate() dispara recalculateStocks() e recalculateCrypto() via
    // Promise.all — a parte síncrona de cada uma roda em ordem: stocks
    // primeiro, cripto depois. Os mocks abaixo respeitam essa ordem de
    // chamada em vez de inspecionar o operador `In()` do TypeORM.
    assetsRepo = {
      find: jest
        .fn()
        .mockResolvedValueOnce([stockAsset])
        .mockResolvedValueOnce([cryptoAsset]),
    };

    operationsRepo = {
      find: jest
        .fn()
        .mockResolvedValueOnce([
          op({
            type: OperationType.BUY,
            assetId: stockAsset.id,
            operationDate: '2026-01-01',
            quantity: dec('1000'),
            unitPrice: dec('30'),
          }),
          op({
            type: OperationType.SELL,
            assetId: stockAsset.id,
            operationDate: '2026-01-10',
            quantity: dec('1000'),
            unitPrice: dec('10'), // prejuízo de 20.000
          }),
        ])
        .mockResolvedValueOnce([
          op({
            type: OperationType.BUY,
            assetId: cryptoAsset.id,
            operationDate: '2026-01-01',
            quantity: dec('1'),
            unitPrice: dec('10000'),
          }),
          op({
            type: OperationType.SELL,
            assetId: cryptoAsset.id,
            operationDate: '2026-01-15',
            quantity: dec('1'),
            unitPrice: dec('50000'), // ganho de 40.000
          }),
        ]),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        TaxService,
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        {
          provide: getRepositoryToken(TaxMonthlyAssessment),
          useValue: assessmentsRepo,
        },
      ],
    }).compile();

    service = moduleRef.get(TaxService);
  });

  it('prejuízo em ações não afeta o saldo de cripto, e vice-versa', async () => {
    await service.recalculate(userId);

    const stockRow = savedRows.find(
      (r) =>
        r.assetClass === TaxAssetClass.ACOES &&
        r.modality === TaxModality.SWING,
    )!;
    const cryptoRow = savedRows.find(
      (r) => r.assetClass === TaxAssetClass.CRYPTO,
    )!;

    expect(stockRow).toBeDefined();
    expect(cryptoRow).toBeDefined();

    // ações: prejuízo grande, vendas >20k (não isento) — carrega prejuízo
    expect(stockRow.grossResult.toFixed(2)).toBe('-20000.00');
    expect(stockRow.taxDue.toFixed(2)).toBe('0.00');
    expect(stockRow.lossCarriedToNextMonth.toFixed(2)).toBe('20000.00');

    // cripto: ganho grande, vendas >35k (não isento) — se o prejuízo de
    // ações vazasse para cá, o imposto seria menor que 15% sobre o ganho cheio
    expect(cryptoRow.grossResult.toFixed(2)).toBe('40000.00');
    expect(cryptoRow.taxableGain.toFixed(2)).toBe('40000.00');
    expect(cryptoRow.taxDue.toFixed(2)).toBe('6000.00'); // 40000 * 0.15, sem compensação
    expect(cryptoRow.modality).toBe(TaxModality.UNIFIED);
  });
});
