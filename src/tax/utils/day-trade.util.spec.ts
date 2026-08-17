import { buildDayTradeSet, isDayTrade } from './day-trade.util';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';

function op(partial: Partial<Operation> & { type: OperationType }): Operation {
  return {
    id: 'op',
    userId: 'user-1',
    assetId: 'asset-1',
    custodianId: 'custodian-1',
    operationDate: '2026-01-01',
    ...partial,
  } as Operation;
}

describe('buildDayTradeSet', () => {
  it('marca como day trade quando há compra e venda do mesmo ativo no mesmo dia, mesma corretora', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 'a1',
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 'a1',
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 'a1', '2026-01-05')).toBe(true);
  });

  it('marca como day trade mesmo com compra e venda em corretoras diferentes', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 'a1',
        custodianId: 'corretora-A',
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 'a1',
        custodianId: 'corretora-B',
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 'a1', '2026-01-05')).toBe(true);
  });

  it('não marca como day trade quando só há venda no dia (swing trade)', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 'a1',
        operationDate: '2026-01-01',
      }),
      op({
        type: OperationType.SELL,
        assetId: 'a1',
        operationDate: '2026-01-10',
      }),
    ]);

    expect(isDayTrade(set, 'a1', '2026-01-10')).toBe(false);
  });

  it('trata ativos diferentes no mesmo dia de forma independente', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.BUY,
        assetId: 'a1',
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 'a1',
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 'a2',
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 'a1', '2026-01-05')).toBe(true);
    expect(isDayTrade(set, 'a2', '2026-01-05')).toBe(false);
  });

  it('ignora eventos que não são BUY/SELL (SPLIT, BONUS, DIVIDEND)', () => {
    const set = buildDayTradeSet([
      op({
        type: OperationType.SPLIT,
        assetId: 'a1',
        operationDate: '2026-01-05',
      }),
      op({
        type: OperationType.SELL,
        assetId: 'a1',
        operationDate: '2026-01-05',
      }),
    ]);

    expect(isDayTrade(set, 'a1', '2026-01-05')).toBe(false);
  });
});
