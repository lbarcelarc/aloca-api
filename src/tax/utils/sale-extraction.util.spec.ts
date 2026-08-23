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
  describe('despesas e base de custo', () => {
    it('desconta as taxas da VENDA do ganho tributável', () => {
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
          quantity: dec('100'),
          unitPrice: dec('15'),
          fees: dec('9.90'),
        }),
      ];

      const [venda] = extractSaleEvents(operations, new Set());

      // 1.500 de venda − 1.000 de custo − 9,90 de despesa. Sem o desconto,
      // o imposto sairia maior que o devido — erro contra o contribuinte,
      // e em silêncio.
      expect(venda.ganho.toFixed(2)).toBe('490.10');
    });

    it('a isenção continua sendo aferida pelo valor BRUTO da alienação', () => {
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
          quantity: dec('100'),
          unitPrice: dec('15'),
          fees: dec('9.90'),
        }),
      ];

      const [venda] = extractSaleEvents(operations, new Set());

      // A assimetria com o ganho é deliberada: o limite mensal (R$ 20 mil)
      // é sobre o TOTAL DAS ALIENAÇÕES. Descontar a corretagem daqui
      // aumentaria artificialmente quanto se pode vender isento.
      expect(venda.valorVenda.toFixed(2)).toBe('1500.00');
    });

    it('as taxas da COMPRA entram pelo preço médio, e uma vez só', () => {
      const operations = [
        op({
          type: OperationType.BUY,
          operationDate: '2026-01-05',
          quantity: dec('100'),
          unitPrice: dec('10'),
          fees: dec('20.00'),
        }),
        op({
          type: OperationType.SELL,
          operationDate: '2026-02-10',
          quantity: dec('100'),
          unitPrice: dec('15'),
        }),
      ];

      const [venda] = extractSaleEvents(operations, new Set());

      // Custo = 1.000 + 20 de corretagem, já dentro do PM (10,20). Ganho
      // de 480, e não 460: a taxa da compra é descontada UMA vez, pelo
      // custo. Se este número virar 460, alguém passou a somá-la de novo
      // aqui.
      expect(venda.ganho.toFixed(2)).toBe('480.00');
    });

    it('venda parcial só leva a parte proporcional do custo, mas a taxa inteira', () => {
      const operations = [
        op({
          type: OperationType.BUY,
          operationDate: '2026-01-05',
          quantity: dec('100'),
          unitPrice: dec('10'),
          fees: dec('20.00'),
        }),
        op({
          type: OperationType.SELL,
          operationDate: '2026-02-10',
          quantity: dec('40'),
          unitPrice: dec('15'),
          fees: dec('5.00'),
        }),
      ];

      const [venda] = extractSaleEvents(operations, new Set());

      // 600 − (40 × 10,20) − 5 = 600 − 408 − 5. A despesa pertence INTEIRA
      // à venda que a gerou; só o custo de aquisição é proporcional.
      expect(venda.ganho.toFixed(2)).toBe('187.00');
    });

    it('taxa maior que o lucro vira prejuízo, que é compensável', () => {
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
          quantity: dec('100'),
          unitPrice: dec('10.05'),
          fees: dec('30.00'),
        }),
      ];

      const [venda] = extractSaleEvents(operations, new Set());

      // 5 de lucro bruto menos 30 de despesa: a operação deu prejuízo de
      // verdade, e é assim que ela tem que entrar na apuração.
      expect(venda.ganho.toFixed(2)).toBe('-25.00');
    });
  });
});
