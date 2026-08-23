import Decimal from 'decimal.js';
import { extractCryptoSaleEvents } from './crypto-sale-extraction.util';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';

let counter = 0;

function op(partial: Partial<Operation> & { type: OperationType }): Operation {
  counter += 1;
  return {
    id: `op-${counter}`,
    userId: 'user-1',
    assetId: 'asset-btc',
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

describe('extractCryptoSaleEvents', () => {
  beforeEach(() => {
    counter = 0;
  });

  it('calcula o ganho sem rótulo de modalidade', () => {
    const operations = [
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: dec('2'),
        unitPrice: dec('150000'),
      }),
      op({
        type: OperationType.SELL,
        operationDate: '2026-01-05', // mesmo dia da compra — não importa pra cripto
        quantity: dec('1'),
        unitPrice: dec('180000'),
      }),
    ];

    const sales = extractCryptoSaleEvents(operations);

    expect(sales).toHaveLength(1);
    expect(sales[0].referenceMonth).toBe('2026-01-01');
    expect(sales[0].valorVenda.toFixed(2)).toBe('180000.00');
    expect(sales[0].ganho.toFixed(2)).toBe('30000.00'); // 180000 - 150000
    expect(
      (sales[0] as unknown as { modality?: unknown }).modality,
    ).toBeUndefined();
  });

  it('ignora operações que não são SELL', () => {
    const operations = [
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: dec('1'),
        unitPrice: dec('100000'),
      }),
    ];

    expect(extractCryptoSaleEvents(operations)).toHaveLength(0);
  });
  it('desconta a taxa da venda também na cripto', () => {
    // Cripto reaproveita a mesma extração das ações, então a correção
    // vale para as duas — este teste é o que garante que continue assim
    // se alguém separar os caminhos.
    const operations = [
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-05',
        quantity: dec('1'),
        unitPrice: dec('150000'),
      }),
      op({
        type: OperationType.SELL,
        operationDate: '2026-01-20',
        quantity: dec('1'),
        unitPrice: dec('180000'),
        fees: dec('450.00'),
      }),
    ];

    const [venda] = extractCryptoSaleEvents(operations);

    expect(venda.ganho.toFixed(2)).toBe('29550.00');
    // A isenção de R$ 35 mil segue sendo aferida pelo valor bruto.
    expect(venda.valorVenda.toFixed(2)).toBe('180000.00');
  });
});
