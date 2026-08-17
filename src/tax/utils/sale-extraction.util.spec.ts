import Decimal from 'decimal.js';
import { extractSaleEvents } from './sale-extraction.util';
import { buildDayTradeSet } from './day-trade.util';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';
import { TaxModality } from '../entities/tax-monthly-assessment.entity';

let counter = 0;

function op(partial: Partial<Operation> & { type: OperationType }): Operation {
  counter += 1;
  return {
    id: `op-${counter}`,
    userId: 'user-1',
    assetId: 'asset-1',
    custodianId: 'custodian-1',
    operationDate: '2026-01-01',
    quantity: null,
    unitPrice: null,
    fees: null,
    splitRatioFrom: null,
    splitRatioTo: null,
    bonusQuantity: null,
    bonusCostValue: null,
    totalAmount: null,
    notes: null,
    createdAt: new Date(2026, 0, 1, 0, 0, counter),
    updatedAt: new Date(2026, 0, 1),
    deletedAt: null,
    ...partial,
  } as Operation;
}

const dec = (v: string) => new Decimal(v);

describe('extractSaleEvents', () => {
  beforeEach(() => {
    counter = 0;
  });

  it('calcula o ganho de uma venda simples usando o PM no momento da venda', () => {
    const operations = [
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.SELL,
        operationDate: '2026-02-10',
        quantity: dec('40'),
        unitPrice: dec('15'),
      }),
    ];

    const sales = extractSaleEvents(operations, new Set());

    expect(sales).toHaveLength(1);
    expect(sales[0].referenceMonth).toBe('2026-02-01');
    expect(sales[0].modality).toBe(TaxModality.SWING);
    expect(sales[0].valorVenda.toFixed(2)).toBe('600.00'); // 40*15
    expect(sales[0].ganho.toFixed(2)).toBe('200.00'); // 600 - 40*10
  });

  it('classifica como DAY trade quando a data está no dayTradeSet', () => {
    const operations = [
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.SELL,
        operationDate: '2026-01-05',
        quantity: dec('30'),
        unitPrice: dec('12'),
      }),
    ];

    const dayTradeSet = buildDayTradeSet(operations);
    const sales = extractSaleEvents(operations, dayTradeSet);

    expect(sales[0].modality).toBe(TaxModality.DAY);
  });

  it('ignora operações que não são SELL', () => {
    const operations = [
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.SPLIT,
        operationDate: '2026-01-06',
        splitRatioFrom: 1,
        splitRatioTo: 2,
      }),
    ];

    expect(extractSaleEvents(operations, new Set())).toHaveLength(0);
  });
});
