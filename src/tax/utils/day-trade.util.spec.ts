import { buildDayTradeSet, isDayTrade } from './day-trade.util';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';

function op(partial: Partial<Operation> & { type: OperationType }): Operation {
  return {
    id: 1036,
    userId: 1047,
    assetId: 1014,
    custodianId: 1031,
    operationDate: '2026-01-01',
    ...partial,
  } as Operation;
}

describe('buildDayTradeSet', () => {
  it('marca como day trade quando há compra e venda do mesmo ativo no mesmo dia, mesma corretora', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 1003,
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 1003,
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 1003, '2026-01-05')).toBe(true);
  });

  it('marca como day trade mesmo com compra e venda em corretoras diferentes', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 1003,
        custodianId: 1028,
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 1003,
        custodianId: 1029,
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 1003, '2026-01-05')).toBe(true);
  });

  it('não marca como day trade quando só há venda no dia (swing trade)', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 1003,
        operationDate: '2026-01-01',
      }),
      op({
        type: OperationType.SELL,
        assetId: 1003,
        operationDate: '2026-01-10',
      }),
    ]);

    expect(isDayTrade(set, 1003, '2026-01-10')).toBe(false);
  });

  it('trata ativos diferentes no mesmo dia de forma independente', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 1003,
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 1003,
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 1004,
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 1003, '2026-01-05')).toBe(true);
    expect(isDayTrade(set, 1004, '2026-01-05')).toBe(false);
  });

  it('ignora eventos que não são BUY/SELL (SPLIT, BONUS, DIVIDEND)', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.SPLIT,
        assetId: 1003,
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 1003,
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 1003, '2026-01-05')).toBe(false);
  });
});
