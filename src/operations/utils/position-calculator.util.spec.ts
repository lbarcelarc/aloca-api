import Decimal from 'decimal.js';
import {
  calculatePosition,
  findCustodyBreach,
  InsufficientCustodyError,
} from './position-calculator.util';
import { Operation, OperationType } from '../entities/operation.entity';

let opCounter = 0;

function op(partial: Partial<Operation> & { type: OperationType }): Operation {
  opCounter += 1;
  return {
    id: `op-${opCounter}`,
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
    createdAt: new Date(2026, 0, 1, 0, 0, opCounter),
    updatedAt: new Date(2026, 0, 1),
    deletedAt: null,
    ...partial,
  } as Operation;
}

const dec = (v: string) => new Decimal(v);

describe('calculatePosition', () => {
  beforeEach(() => {
    opCounter = 0;
  });

  it('compra simples: quantidade e PM refletem a compra', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
    ]);

    expect(position.quantity.toString()).toBe('100');
    expect(position.avgPrice.toFixed(2)).toBe('10.00');
  });

  it('compra + venda parcial: o PM das cotas remanescentes não muda', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.SELL,
        operationDate: '2026-02-01',
        quantity: dec('40'),
        unitPrice: dec('15'), // preço de venda não influencia o PM remanescente
      }),
    ]);

    expect(position.quantity.toString()).toBe('60');
    expect(position.avgPrice.toFixed(2)).toBe('10.00');
  });

  it('venda maior que a custódia disponível é bloqueada', () => {
    const operations = [
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('60'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.SELL,
        operationDate: '2026-02-01',
        quantity: dec('200'),
        unitPrice: dec('15'),
      }),
    ];

    expect(() => calculatePosition(operations)).toThrow(
      InsufficientCustodyError,
    );
  });

  it('desdobramento 1:2 dobra a quantidade e divide o PM pela metade', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.SPLIT,
        operationDate: '2026-02-01',
        splitRatioFrom: 1,
        splitRatioTo: 2,
      }),
    ]);

    expect(position.quantity.toString()).toBe('200');
    expect(position.avgPrice.toFixed(2)).toBe('5.00');
    expect(position.totalCost.toFixed(2)).toBe('1000.00');
  });

  it('grupamento 10:1 reduz a quantidade e multiplica o PM por 10', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('1000'),
        unitPrice: dec('1'),
      }),
      op({
        type: OperationType.REVERSE_SPLIT,
        operationDate: '2026-02-01',
        splitRatioFrom: 10,
        splitRatioTo: 1,
      }),
    ]);

    expect(position.quantity.toString()).toBe('100');
    expect(position.avgPrice.toFixed(2)).toBe('10.00');
  });

  it('bonificação aumenta a quantidade e dilui o PM proporcionalmente (custo zero)', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.BONUS,
        operationDate: '2026-02-01',
        bonusQuantity: dec('10'),
        bonusCostValue: null,
      }),
    ]);

    expect(position.quantity.toString()).toBe('110');
    expect(position.totalCost.toFixed(2)).toBe('1000.00');
    expect(position.avgPrice.toFixed(4)).toBe('9.0909');
  });

  it('bonificação com custo declarado soma ao custo total (não dilui na mesma proporção)', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.BONUS,
        operationDate: '2026-02-01',
        bonusQuantity: dec('10'),
        bonusCostValue: dec('50.00'),
      }),
    ]);

    expect(position.quantity.toString()).toBe('110');
    expect(position.totalCost.toFixed(2)).toBe('1050.00');
  });

  it('dividendo e JCP não afetam quantidade nem PM', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
      op({
        type: OperationType.DIVIDEND,
        operationDate: '2026-02-01',
        totalAmount: dec('120.00'),
      }),
      op({
        type: OperationType.JCP,
        operationDate: '2026-03-01',
        totalAmount: dec('30.00'),
      }),
    ]);

    expect(position.quantity.toString()).toBe('100');
    expect(position.avgPrice.toFixed(2)).toBe('10.00');
  });

  it('venda total zera a quantidade e o custo total exatamente', () => {
    const position = calculatePosition([
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('33'),
        unitPrice: dec('7.77'),
      }),
      op({
        type: OperationType.SELL,
        operationDate: '2026-02-01',
        quantity: dec('33'),
        unitPrice: dec('9'),
      }),
    ]);

    expect(position.quantity.toString()).toBe('0');
    expect(position.totalCost.toFixed(2)).toBe('0.00');
    expect(position.avgPrice.toFixed(2)).toBe('0.00');
  });

  it('processa operações fora de ordem cronológica corretamente (ordena por operationDate)', () => {
    const position = calculatePosition([
      op({
        type: OperationType.SELL,
        operationDate: '2026-02-01',
        quantity: dec('40'),
        unitPrice: dec('15'),
      }),
      op({
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: dec('100'),
        unitPrice: dec('10'),
      }),
    ]);

    expect(position.quantity.toString()).toBe('60');
    expect(position.avgPrice.toFixed(2)).toBe('10.00');
  });

  it('custódia é isolada por corretora: outra corretora não altera esta posição', () => {
    // calculatePosition já recebe as operations pré-filtradas por
    // (assetId, custodianId) — este teste documenta que o filtro deve
    // ocorrer antes de chamar a função, nunca agregando corretoras.
    const custodianAOperations = [
      op({
        type: OperationType.BUY,
        custodianId: 'custodian-A',
        operationDate: '2026-01-01',
        quantity: dec('10'),
        unitPrice: dec('10'),
      }),
    ];

    expect(() =>
      calculatePosition([
        ...custodianAOperations,
        op({
          type: OperationType.SELL,
          custodianId: 'custodian-A',
          operationDate: '2026-02-01',
          quantity: dec('20'),
          unitPrice: dec('10'),
        }),
      ]),
    ).toThrow(InsufficientCustodyError);
  });
});

describe('findCustodyBreach', () => {
  beforeEach(() => {
    opCounter = 0;
  });

  it('devolve null quando o ledger fecha', () => {
    const ops = [
      op({
        type: OperationType.BUY,
        quantity: dec('100'),
        unitPrice: dec('10'),
        operationDate: '2026-01-10',
      }),
      op({
        type: OperationType.SELL,
        quantity: dec('40'),
        unitPrice: dec('12'),
        operationDate: '2026-02-10',
      }),
    ];
    expect(findCustodyBreach(ops)).toBeNull();
  });

  it('aponta a venda POSTERIOR que ficou sem lastro, não a compra mexida', () => {
    // É o caso da edição: reduzir a compra de janeiro não quebra janeiro,
    // quebra a venda de agosto. Um "não pode" que não diga isso não tem saída.
    const ops = [
      op({
        type: OperationType.BUY,
        quantity: dec('50'),
        unitPrice: dec('10'),
        operationDate: '2026-01-10',
      }),
      op({
        type: OperationType.SELL,
        quantity: dec('80'),
        unitPrice: dec('12'),
        operationDate: '2026-08-20',
      }),
    ];

    const breach = findCustodyBreach(ops)!;

    expect(breach.operation.operationDate).toBe('2026-08-20');
    expect(breach.requested.toString()).toBe('80');
    expect(breach.available.toString()).toBe('50');
  });

  it('devolve a PRIMEIRA quebra cronológica, não a última', () => {
    const ops = [
      op({
        type: OperationType.SELL,
        quantity: dec('1'),
        unitPrice: dec('12'),
        operationDate: '2026-03-01',
      }),
      op({
        type: OperationType.SELL,
        quantity: dec('2'),
        unitPrice: dec('12'),
        operationDate: '2026-09-01',
      }),
    ];
    expect(findCustodyBreach(ops)!.operation.operationDate).toBe('2026-03-01');
  });

  it('considera desdobramento e bonificação como custódia disponível', () => {
    const ops = [
      op({
        type: OperationType.BUY,
        quantity: dec('100'),
        unitPrice: dec('10'),
        operationDate: '2026-01-10',
      }),
      op({
        type: OperationType.SPLIT,
        splitRatioFrom: 1,
        splitRatioTo: 2,
        operationDate: '2026-02-01',
      }),
      op({
        type: OperationType.SELL,
        quantity: dec('150'),
        unitPrice: dec('6'),
        operationDate: '2026-03-01',
      }),
    ];
    expect(findCustodyBreach(ops)).toBeNull();
  });
});
