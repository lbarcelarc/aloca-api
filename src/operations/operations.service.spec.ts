import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import { OperationsService } from './operations.service';
import { Operation, OperationType } from './entities/operation.entity';
import { Asset, AssetClass } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { Account, AccountType } from '../accounts/entities/account.entity';
import {
  Transaction,
  TransactionKind,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';
import { DataSource } from 'typeorm';
import { PatrimonySnapshotService } from '../patrimony/patrimony-snapshot.service';
import { CashMovementChange } from './dto/update-operation-result.dto';

describe('OperationsService', () => {
  let service: OperationsService;
  let operationsRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    softRemove: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let assetsRepo: { findOne: jest.Mock };
  let custodiansRepo: { findOne: jest.Mock };
  let accountsRepo: { findOne: jest.Mock };
  let transactionsRepo: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    softRemove: jest.Mock;
  };
  let dataSource: { transaction: jest.Mock };
  let snapshots: { ledgerChangeWarning: jest.Mock };

  const userId = 1047;
  const asset = {
    id: 1014,
    userId,
    ticker: 'PETR4',
    name: 'Petrobras',
    class: AssetClass.ACAO,
    currency: 'BRL',
  } as Asset;
  const custodian = { id: 1031, userId, name: 'XP' } as Custodian;
  const account = {
    id: 1005,
    userId,
    name: 'Corretora XP',
    type: AccountType.CHECKING,
    initialBalance: new Decimal('10000.00'),
    initialDate: '2026-01-01',
    archivedAt: null,
  } as Account;

  /** Primeiro movimento de caixa gravado, tipado. */
  const savedMovement = (): Transaction =>
    (transactionsRepo.save.mock.calls as unknown as Transaction[][])[0][0];

  beforeEach(async () => {
    operationsRepo = {
      create: jest.fn(
        (data: Partial<Operation>): Operation => data as Operation,
      ),
      save: jest.fn((data: Operation): Promise<Operation> =>
        Promise.resolve({ ...data, id: data.id ?? 'op-new' }),
      ),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      softRemove: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    assetsRepo = { findOne: jest.fn().mockResolvedValue(asset) };
    custodiansRepo = { findOne: jest.fn().mockResolvedValue(custodian) };
    accountsRepo = { findOne: jest.fn().mockResolvedValue(account) };
    transactionsRepo = {
      create: jest.fn(
        (data: Partial<Transaction>): Transaction => data as Transaction,
      ),
      save: jest.fn((data: Transaction): Promise<Transaction> =>
        Promise.resolve({ ...data, id: data.id ?? 'tx-new' }),
      ),
      find: jest.fn().mockResolvedValue([]),
      softRemove: jest.fn(),
    };
    // O manager da transação devolve os mesmos repositórios, então o teste
    // enxerga o que foi gravado dentro dela.
    const manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === Operation ? operationsRepo : transactionsRepo,
      ),
    };
    dataSource = {
      transaction: jest.fn((cb: (m: typeof manager) => Promise<unknown>) =>
        cb(manager),
      ),
    };

    snapshots = { ledgerChangeWarning: jest.fn().mockResolvedValue(undefined) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OperationsService,
        { provide: getRepositoryToken(Operation), useValue: operationsRepo },
        { provide: getRepositoryToken(Asset), useValue: assetsRepo },
        { provide: getRepositoryToken(Custodian), useValue: custodiansRepo },
        { provide: getRepositoryToken(Account), useValue: accountsRepo },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepo,
        },
        { provide: DataSource, useValue: dataSource },
        { provide: PatrimonySnapshotService, useValue: snapshots },
      ],
    }).compile();

    service = moduleRef.get(OperationsService);
  });

  it('cria uma compra simples', async () => {
    const result = await service.create(userId, {
      type: OperationType.BUY,
      assetId: asset.id,
      custodianId: custodian.id,
      operationDate: '2026-01-01',
      quantity: '100',
      unitPrice: '10.00',
    });

    expect((result.quantity as Decimal).toString()).toBe('100');
    expect((result.unitPrice as Decimal).toFixed(2)).toBe('10.00');
  });

  it('bloqueia venda maior que a custódia disponível', async () => {
    operationsRepo.find.mockResolvedValueOnce([
      {
        id: 1037,
        userId,
        assetId: asset.id,
        custodianId: custodian.id,
        type: OperationType.BUY,
        operationDate: '2026-01-01',
        quantity: new Decimal('60'),
        unitPrice: new Decimal('10'),
        fees: null,
        splitRatioFrom: null,
        splitRatioTo: null,
        bonusQuantity: null,
        bonusCostValue: null,
        totalAmount: null,
        createdAt: new Date('2026-01-01'),
      },
    ]);

    await expect(
      service.create(userId, {
        type: OperationType.SELL,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-02-01',
        quantity: '200',
        unitPrice: '15.00',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejeita ativo inexistente para o usuário', async () => {
    assetsRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.create(userId, {
        type: OperationType.BUY,
        assetId: 1035,
        custodianId: custodian.id,
        operationDate: '2026-01-01',
        quantity: '10',
        unitPrice: '10',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejeita quantidade zero ou negativa', async () => {
    await expect(
      service.create(userId, {
        type: OperationType.BUY,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-01-01',
        quantity: '0',
        unitPrice: '10',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('registra desdobramento (SPLIT) sem quantity/unitPrice', async () => {
    const result = await service.create(userId, {
      type: OperationType.SPLIT,
      assetId: asset.id,
      custodianId: custodian.id,
      operationDate: '2026-01-01',
      splitRatioFrom: 1,
      splitRatioTo: 2,
    });

    expect(result.splitRatioFrom).toBe(1);
    expect(result.splitRatioTo).toBe(2);
    expect(result.quantity).toBeNull();
  });

  it('rejeita split com from igual a to', async () => {
    await expect(
      service.create(userId, {
        type: OperationType.SPLIT,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-01-01',
        splitRatioFrom: 2,
        splitRatioTo: 2,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('registra bonificação com custo default zero', async () => {
    const result = await service.create(userId, {
      type: OperationType.BONUS,
      assetId: asset.id,
      custodianId: custodian.id,
      operationDate: '2026-01-01',
      bonusQuantity: '10',
    });

    expect((result.bonusQuantity as Decimal).toString()).toBe('10');
    expect(result.bonusCostValue).toBeNull();
  });

  it('exclui a operação carregada, e não por critério (validação e hooks de entidade)', async () => {
    const operation = { id: 1037, userId } as Operation;
    operationsRepo.findOne.mockResolvedValueOnce(operation);

    await service.remove(1037, userId);

    expect(operationsRepo.softRemove).toHaveBeenCalledWith(operation);
  });
  describe('ponte com o caixa', () => {
    const comprar = (extra: Record<string, unknown> = {}) =>
      service.create(userId, {
        type: OperationType.BUY,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-01-05',
        quantity: '100',
        unitPrice: '34.90',
        fees: '9.90',
        cashAccountId: account.id,
        ...extra,
      });

    it('sem cashAccountId, não toca no caixa', async () => {
      await service.create(userId, {
        type: OperationType.BUY,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-01-05',
        quantity: '100',
        unitPrice: '34.90',
      });

      // Opcional é o que permite quem usa só a carteira seguir usando.
      expect(transactionsRepo.save).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('a compra debita o valor financeiro efetivo, com taxas', async () => {
      const operation = await comprar();

      const movement = savedMovement();
      expect(movement.amount.toFixed(2)).toBe('3499.90');
      expect(movement.accountId).toBe(account.id);
      expect(movement.destinationAccountId).toBeNull();
      expect(operation.cashMovement?.direction).toBe('DEBIT');
    });

    it('a venda credita a conta: origem vazia, conta no destino', async () => {
      operationsRepo.find.mockResolvedValueOnce([
        {
          id: 1040,
          userId,
          assetId: asset.id,
          custodianId: custodian.id,
          type: OperationType.BUY,
          operationDate: '2026-01-01',
          quantity: new Decimal('100'),
          unitPrice: new Decimal('30.00'),
          fees: null,
        } as Operation,
      ]);

      const operation = await service.create(userId, {
        type: OperationType.SELL,
        assetId: asset.id,
        custodianId: custodian.id,
        operationDate: '2026-02-10',
        quantity: '100',
        unitPrice: '40.00',
        fees: '9.90',
        cashAccountId: account.id,
      });

      const movement = savedMovement();
      expect(movement.amount.toFixed(2)).toBe('3990.10');
      expect(movement.accountId).toBeNull();
      expect(movement.destinationAccountId).toBe(account.id);
      expect(operation.cashMovement?.direction).toBe('CREDIT');
    });

    it('o movimento é TRANSFER e nunca despesa, sem categoria', async () => {
      await comprar();

      const movement = savedMovement();
      // Aportar não é gastar: como EXPENSE, o relatório de gasto por
      // categoria ficaria inutilizável em qualquer mês com aporte.
      expect(movement.type).toBe(TransactionKind.TRANSFER);
      expect(movement.categoryId).toBeNull();
      expect(movement.categoryNameSnapshot).toBeNull();
    });

    it('nasce PAID na data da operação, senão o débito não apareceria', async () => {
      await comprar();

      const movement = savedMovement();
      expect(movement.status).toBe(TransactionStatus.PAID);
      expect(movement.paidAt?.toISOString().slice(0, 10)).toBe('2026-01-05');
      expect(movement.competenceDate).toBe('2026-01-01');
      expect(movement.operationId).toBe('op-new');
    });

    it('operação e movimento nascem na MESMA transação de banco', async () => {
      await comprar();

      // Em dois commits, uma falha no segundo deixaria a compra no
      // portfólio sem o débito na conta — o furo que a ponte fecha,
      // agora intermitente e mais difícil de perceber.
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });

    it('excluir a operação exclui o movimento junto', async () => {
      const operation = { id: 1037, userId } as Operation;
      const movement = { id: 1045, operationId: 1037 } as Transaction;
      operationsRepo.findOne.mockResolvedValueOnce(operation);
      // mockResolvedValue, não Once: o findOne já consulta os movimentos
      // para montar o `cashMovement` da resposta.
      transactionsRepo.find.mockResolvedValue([movement]);

      await service.remove(1037, userId);

      // A FK é CASCADE, mas softRemove não dispara FK nenhuma: sem a
      // exclusão explícita, ficaria um débito na conta por uma compra
      // que não existe mais.
      expect(transactionsRepo.softRemove).toHaveBeenCalledWith([movement]);
      expect(operationsRepo.softRemove).toHaveBeenCalledWith(operation);
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });

    it('recusa conta arquivada', async () => {
      accountsRepo.findOne.mockResolvedValueOnce({
        ...account,
        archivedAt: new Date('2026-01-01T00:00:00.000Z'),
      });

      await expect(comprar()).rejects.toThrow(ConflictException);
    });

    it('404 quando a conta não é do usuário', async () => {
      accountsRepo.findOne.mockResolvedValueOnce(null);

      await expect(comprar()).rejects.toThrow(NotFoundException);
    });

    it.each([
      OperationType.SPLIT,
      OperationType.REVERSE_SPLIT,
      OperationType.BONUS,
    ])(
      'recusa caixa em %s, que muda cotas e não move dinheiro',
      async (type) => {
        await expect(
          service.create(userId, {
            type,
            assetId: asset.id,
            custodianId: custodian.id,
            operationDate: '2026-01-05',
            splitRatioFrom: 1,
            splitRatioTo: 2,
            bonusQuantity: '10',
            cashAccountId: account.id,
          }),
        ).rejects.toThrow(BadRequestException);
      },
    );

    describe('provento (Bloco 4b)', () => {
      const receber = (extra: Record<string, unknown> = {}) =>
        service.create(userId, {
          type: OperationType.DIVIDEND,
          assetId: asset.id,
          custodianId: custodian.id,
          operationDate: '2026-07-20',
          totalAmount: '180.00',
          cashAccountId: account.id,
          ...extra,
        });

      const comprado = () => [
        {
          id: 1040,
          userId,
          assetId: asset.id,
          custodianId: custodian.id,
          type: OperationType.BUY,
          operationDate: '2026-01-01',
          quantity: new Decimal('100'),
          unitPrice: new Decimal('30.00'),
          fees: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        } as Operation,
      ];

      it('a linha é INCOME, não TRANSFER — e essa é a decisão do bloco', async () => {
        operationsRepo.find.mockResolvedValueOnce(comprado());

        const operation = await receber();

        // TRANSFER também caberia no CHECK e não teria exigido migration
        // nenhuma. Foi recusada: TRANSFER significa o mesmo dinheiro
        // mudando de lugar DENTRO do patrimônio, e o caixa está fora
        // dele. Como TRANSFER, o provento nunca apareceria em `income` do
        // resumo do mês nem na tela Início.
        const movement = savedMovement();
        expect(movement.type).toBe(TransactionKind.INCOME);
        expect(movement.amount.toFixed(2)).toBe('180.00');
        expect(operation.cashMovement?.kind).toBe(TransactionKind.INCOME);
      });

      it('credita a conta com a conta na ORIGEM, e a direção é CREDIT', async () => {
        operationsRepo.find.mockResolvedValueOnce(comprado());

        const operation = await receber();

        // Em receita o CHECK exige `accountId` preenchido e destino nulo.
        // A direção NÃO pode sair da coluna preenchida — daria DEBIT num
        // crédito.
        const movement = savedMovement();
        expect(movement.accountId).toBe(account.id);
        expect(movement.destinationAccountId).toBeNull();
        expect(operation.cashMovement?.direction).toBe('CREDIT');
      });

      it('não tem categoria: a classificação é o ativo, e ela mora na operação', async () => {
        operationsRepo.find.mockResolvedValueOnce(comprado());

        await receber();

        // O CHECK exige as duas nulas na forma vinculada — e semear uma
        // categoria "Dividendos" é proibido pelo projeto, porque convida
        // a relançar como receita o que o patrimônio já contabiliza.
        const movement = savedMovement();
        expect(movement.categoryId).toBeNull();
        expect(movement.categoryNameSnapshot).toBeNull();
      });

      it('AS DUAS DATAS: data-ex na operação, pagamento na linha de caixa', async () => {
        operationsRepo.find.mockResolvedValueOnce(comprado());

        await receber({ paymentDate: '2026-08-14' });

        // A data-ex fica na operação (é ela que conta no ganho do mês);
        // as três datas da linha de caixa são a de PAGAMENTO, porque o
        // saldo só pode mudar quando o dinheiro existe. Os dois meses são
        // diferentes de propósito.
        const movement = savedMovement();
        expect(movement.dueDate).toBe('2026-08-14');
        expect(movement.competenceDate).toBe('2026-08-01');
        expect(movement.paidAt?.toISOString()).toBe('2026-08-14T12:00:00.000Z');
      });

      it('sem data de pagamento, o dinheiro anda na data-ex', async () => {
        operationsRepo.find.mockResolvedValueOnce(comprado());

        await receber();

        expect(savedMovement().dueDate).toBe('2026-07-20');
      });

      it('recusa data de pagamento em compra, onde a liquidação não é modelada', async () => {
        // Aceitar e ignorar faria o usuário acreditar que informou o dia
        // em que o dinheiro andou.
        await expect(
          service.create(userId, {
            type: OperationType.BUY,
            assetId: asset.id,
            custodianId: custodian.id,
            operationDate: '2026-01-05',
            quantity: '100',
            unitPrice: '34.90',
            paymentDate: '2026-01-07',
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('custódia zerada na data-ex vira PERGUNTA, nunca recusa', async () => {
        // Vendeu tudo em junho e lançou um provento com data-ex em julho:
        // acontece por data-ex digitada errada, e acontece de verdade
        // quando o papel estava em outra corretora. Recusar erraria o
        // segundo caso; calar fabricaria ganho no primeiro.
        operationsRepo.find.mockResolvedValueOnce([
          ...comprado(),
          {
            id: 1041,
            userId,
            assetId: asset.id,
            custodianId: custodian.id,
            type: OperationType.SELL,
            operationDate: '2026-06-30',
            quantity: new Decimal('100'),
            unitPrice: new Decimal('35.00'),
            fees: null,
            createdAt: new Date('2026-06-30T00:00:00.000Z'),
          } as Operation,
        ]);

        const operation = await receber();

        expect(operation.custodyHint).toMatch(/data-ex/);
        expect(operation.custodyHint).toMatch(/outra corretora/);
        // PERGUNTA, não diagnóstico: os dois casos dão o mesmo número.
        expect(operation.custodyHint).toMatch(/[Cc]onfira/);
        expect(operation.custodyHint).not.toMatch(/está errada|você errou/);
      });

      it('com custódia na data-ex, a chave é OMITIDA — não vem null', async () => {
        operationsRepo.find.mockResolvedValueOnce(comprado());

        const operation = await receber();

        // Ausente é "nada a conferir". Um null fixo treinaria a ignorar.
        expect('custodyHint' in operation).toBe(false);
      });

      it('vendeu DEPOIS da data-ex: não pergunta nada', async () => {
        // O caso legítimo mais comum — passou a ex, vendeu, recebeu
        // semanas depois. A posição de HOJE está zerada e o fato é
        // válido: quem responde é a posição NA data-ex.
        operationsRepo.find.mockResolvedValueOnce([
          ...comprado(),
          {
            id: 1041,
            userId,
            assetId: asset.id,
            custodianId: custodian.id,
            type: OperationType.SELL,
            operationDate: '2026-07-25',
            quantity: new Decimal('100'),
            unitPrice: new Decimal('35.00'),
            fees: null,
            createdAt: new Date('2026-07-25T00:00:00.000Z'),
          } as Operation,
        ]);

        const operation = await receber();

        expect('custodyHint' in operation).toBe(false);
      });
    });

    it('recusa venda cujas taxas superam o produto', async () => {
      operationsRepo.find.mockResolvedValueOnce([
        {
          id: 1040,
          userId,
          assetId: asset.id,
          custodianId: custodian.id,
          type: OperationType.BUY,
          operationDate: '2026-01-01',
          quantity: new Decimal('100'),
          unitPrice: new Decimal('30.00'),
          fees: null,
        } as Operation,
      ]);

      await expect(
        service.create(userId, {
          type: OperationType.SELL,
          assetId: asset.id,
          custodianId: custodian.id,
          operationDate: '2026-02-10',
          quantity: '1',
          unitPrice: '10.00',
          fees: '15.00',
          cashAccountId: account.id,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('OperationsService.update', () => {
    // A edição é o caminho em que caixa, portfólio, patrimônio, apuração e
    // importação se encontram — cada bloco abaixo cobre uma dessas pontas.
    const buy = (over: Partial<Operation> = {}): Operation =>
      ({
        id: 1037,
        userId,
        assetId: asset.id,
        custodianId: custodian.id,
        type: OperationType.BUY,
        operationDate: '2026-01-10',
        quantity: new Decimal('100'),
        unitPrice: new Decimal('34.90'),
        fees: new Decimal('9.90'),
        notes: null,
        importBatchId: null,
        createdAt: new Date('2026-01-10T12:00:00Z'),
        ...over,
      }) as Operation;

    const movementOf = (over: Partial<Transaction> = {}): Transaction =>
      ({
        id: 1045,
        userId,
        operationId: 1037,
        type: TransactionKind.TRANSFER,
        status: TransactionStatus.PAID,
        amount: new Decimal('3499.90'),
        accountId: account.id,
        destinationAccountId: null,
        competenceDate: '2026-01-01',
        dueDate: '2026-01-10',
        paidAt: new Date('2026-01-10T12:00:00.000Z'),
        ...over,
      }) as Transaction;

    it('recalcula o valor do movimento pelo cash-movement.util (taxas somam na compra)', async () => {
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy()]);
      transactionsRepo.find.mockResolvedValue([movementOf()]);

      const result = await service.update(1037, userId, { quantity: '50' });

      expect(result.cashMovementChange).toBe(CashMovementChange.UPDATED);
      // 50 x 34,90 + 9,90 — o financeiro efetivo, não a base de custo.
      expect(result.operation.cashMovement!.amount.toFixed(2)).toBe('1754.90');
    });

    it('move as TRÊS datas do movimento quando a data da operação muda', async () => {
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy()]);
      const movement = movementOf();
      transactionsRepo.find.mockResolvedValue([movement]);

      await service.update(1037, userId, { operationDate: '2026-03-05' });

      expect(movement.competenceDate).toBe('2026-03-01');
      expect(movement.dueDate).toBe('2026-03-05');
      expect(movement.paidAt!.toISOString()).toBe('2026-03-05T12:00:00.000Z');
    });

    describe('as DUAS datas do provento na edição (Bloco 4b)', () => {
      const dividend = (over: Partial<Operation> = {}): Operation =>
        buy({
          type: OperationType.DIVIDEND,
          operationDate: '2026-07-20',
          quantity: null,
          unitPrice: null,
          fees: null,
          totalAmount: new Decimal('180.00'),
          ...over,
        } as Partial<Operation>);

      const proventoMovement = () =>
        movementOf({
          type: TransactionKind.INCOME,
          amount: new Decimal('180.00'),
          competenceDate: '2026-08-01',
          dueDate: '2026-08-14',
          paidAt: new Date('2026-08-14T12:00:00.000Z'),
        });

      it('corrigir a DATA-EX não move o crédito na conta', async () => {
        // A regra que separa provento de compra. Em compra, mover a data
        // MOVE o dinheiro (caso 2 do aviso de writeCashMovement). Aqui não:
        // corrigir a data-ex diz em que dia o direito nasceu, e o dinheiro
        // entrou no dia em que entrou. Movê-lo junto reescreveria o saldo
        // de um mês por causa de uma correção que não é sobre ele.
        const movement = proventoMovement();
        operationsRepo.findOne.mockResolvedValue(dividend());
        operationsRepo.find.mockResolvedValue([dividend()]);
        transactionsRepo.find.mockResolvedValue([movement]);

        const result = await service.update(1037, userId, {
          operationDate: '2026-07-22',
        });

        expect(movement.dueDate).toBe('2026-08-14');
        expect(movement.competenceDate).toBe('2026-08-01');
        expect(movement.paidAt!.toISOString()).toBe('2026-08-14T12:00:00.000Z');
        expect(result.cashMovementChange).toBe(CashMovementChange.UNCHANGED);
      });

      it('informar a data de pagamento MOVE as três datas do crédito', async () => {
        const movement = proventoMovement();
        operationsRepo.findOne.mockResolvedValue(dividend());
        operationsRepo.find.mockResolvedValue([dividend()]);
        transactionsRepo.find.mockResolvedValue([movement]);

        const result = await service.update(1037, userId, {
          paymentDate: '2026-09-03',
        });

        expect(movement.dueDate).toBe('2026-09-03');
        expect(movement.competenceDate).toBe('2026-09-01');
        expect(movement.paidAt!.toISOString()).toBe('2026-09-03T12:00:00.000Z');
        expect(result.cashMovementChange).toBe(CashMovementChange.UPDATED);
      });

      it('em COMPRA, mover a data MOVE o crédito — a regra oposta', async () => {
        // O mesmo `targetPaymentDate` serve os dois casos, e trocá-los
        // deixaria o saldo de dois meses errado sem nada acusar.
        const movement = movementOf();
        operationsRepo.findOne.mockResolvedValue(buy());
        operationsRepo.find.mockResolvedValue([buy()]);
        transactionsRepo.find.mockResolvedValue([movement]);

        await service.update(1037, userId, { operationDate: '2026-03-05' });

        expect(movement.dueDate).toBe('2026-03-05');
      });

      it('recusa data de pagamento em compra também na edição', async () => {
        operationsRepo.findOne.mockResolvedValue(buy());
        operationsRepo.find.mockResolvedValue([buy()]);
        transactionsRepo.find.mockResolvedValue([movementOf()]);

        await expect(
          service.update(1037, userId, { paymentDate: '2026-03-05' }),
        ).rejects.toThrow(BadRequestException);
      });
    });

    it('cria o movimento quando a operação GANHA cashAccountId', async () => {
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy()]);
      transactionsRepo.find.mockResolvedValue([]);

      const result = await service.update(1037, userId, {
        cashAccountId: account.id,
      });

      expect(result.cashMovementChange).toBe(CashMovementChange.CREATED);
      expect(savedMovement().amount.toFixed(2)).toBe('3499.90');
    });

    it('remove o movimento quando a operação PERDE cashAccountId', async () => {
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy()]);
      transactionsRepo.find.mockResolvedValue([movementOf()]);

      const result = await service.update(1037, userId, {
        cashAccountId: null,
      });

      expect(result.cashMovementChange).toBe(CashMovementChange.REMOVED);
      expect(transactionsRepo.softRemove).toHaveBeenCalled();
      expect(result.operation.cashMovement).toBeNull();
    });

    it('edição só de notes não mexe no movimento nem avisa nada', async () => {
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy()]);
      transactionsRepo.find.mockResolvedValue([movementOf()]);

      const result = await service.update(1037, userId, {
        notes: 'conferido',
      });

      expect(result.cashMovementChange).toBe(CashMovementChange.UNCHANGED);
      expect(result.snapshotStaleWarning).toBeUndefined();
      expect(result.taxAssessmentWarning).toBeUndefined();
    });

    it('recusa a edição que deixaria uma venda FUTURA sem lastro, nomeando a venda', async () => {
      const sale = {
        ...buy({ id: 1038, type: OperationType.SELL }),
        operationDate: '2026-08-20',
        quantity: new Decimal('80'),
        createdAt: new Date('2026-08-20T12:00:00Z'),
      } as Operation;
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy(), sale]);
      transactionsRepo.find.mockResolvedValue([]);

      await expect(
        service.update(1037, userId, { quantity: '50' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.update(1037, userId, { quantity: '50' }),
      ).rejects.toThrow(/venda de 80 PETR4 de 20\/08\/2026 \(operação 1038\)/);
    });

    it('a validação de custódia é sobre a série com a operação SUBSTITUÍDA', async () => {
      // Se a série fosse a de antes MAIS o candidato, haveria 150 cotas e a
      // venda de 80 passaria. Substituindo, sobram 50.
      const sale = {
        ...buy({ id: 1038, type: OperationType.SELL }),
        operationDate: '2026-08-20',
        quantity: new Decimal('80'),
        createdAt: new Date('2026-08-20T12:00:00Z'),
      } as Operation;
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy(), sale]);
      transactionsRepo.find.mockResolvedValue([]);

      await expect(
        service.update(1037, userId, { quantity: '100' }),
      ).resolves.toBeDefined();
    });

    it('recusa reduzir a própria venda abaixo do lastro, com mensagem própria', async () => {
      const sale = buy({
        id: 1038,
        type: OperationType.SELL,
        operationDate: '2026-02-01',
        quantity: new Decimal('10'),
        createdAt: new Date('2026-02-01T12:00:00Z'),
      });
      operationsRepo.findOne.mockResolvedValue(sale);
      operationsRepo.find.mockResolvedValue([buy(), sale]);
      transactionsRepo.find.mockResolvedValue([]);

      await expect(
        service.update(1038, userId, { quantity: '500' }),
      ).rejects.toThrow(/esta própria venda sem lastro/);
    });

    it('desvincula do lote de importação quando o valor muda', async () => {
      operationsRepo.findOne.mockResolvedValue(buy({ importBatchId: 1022 }));
      operationsRepo.find.mockResolvedValue([buy({ importBatchId: 1022 })]);
      transactionsRepo.find.mockResolvedValue([]);

      const result = await service.update(1037, userId, {
        unitPrice: '35.00',
      });

      expect(result.detachedFromImportBatch).toBe(true);
      expect(result.operation.importBatchId).toBeNull();
    });

    it('NÃO desvincula do lote numa edição só de notes', async () => {
      operationsRepo.findOne.mockResolvedValue(buy({ importBatchId: 1022 }));
      operationsRepo.find.mockResolvedValue([buy({ importBatchId: 1022 })]);
      transactionsRepo.find.mockResolvedValue([]);

      const result = await service.update(1037, userId, { notes: 'ok' });

      expect(result.detachedFromImportBatch).toBe(false);
      expect(result.operation.importBatchId).toBe(1022);
    });

    it('avisa que a série de patrimônio e a apuração ficaram obsoletas, sem regravar', async () => {
      snapshots.ledgerChangeWarning.mockResolvedValue('série obsoleta');
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy()]);
      transactionsRepo.find.mockResolvedValue([]);

      const result = await service.update(1037, userId, {
        operationDate: '2026-03-05',
      });

      // O mês mais ANTIGO entre o de antes e o de depois.
      expect(snapshots.ledgerChangeWarning).toHaveBeenCalledWith(
        userId,
        '2026-01-01',
      );
      expect(result.snapshotStaleWarning).toBe('série obsoleta');
      expect(result.taxAssessmentWarning).toMatch(/apuração de ações\/BDR/);
    });

    it('recusa campo de compra/venda em operação de outro tipo', async () => {
      operationsRepo.findOne.mockResolvedValue(
        buy({
          type: OperationType.DIVIDEND,
          totalAmount: new Decimal('120.00'),
        }),
      );

      await expect(
        service.update(1037, userId, { quantity: '10' }),
      ).rejects.toThrow(/só existe em compra e venda/);
    });

    it('recusa vincular conta ARQUIVADA, e mantém a que já estava sem revalidar', async () => {
      operationsRepo.findOne.mockResolvedValue(buy());
      operationsRepo.find.mockResolvedValue([buy()]);
      transactionsRepo.find.mockResolvedValue([movementOf()]);
      accountsRepo.findOne.mockResolvedValue({
        ...account,
        id: 1006,
        archivedAt: new Date(),
      });

      await expect(
        service.update(1037, userId, { cashAccountId: 1006 }),
      ).rejects.toThrow(ConflictException);

      // A conta que já estava vinculada não é revalidada: corrigir um
      // registro antigo não é lançamento novo.
      await expect(
        service.update(1037, userId, { quantity: '50' }),
      ).resolves.toBeDefined();
    });

    it('404 em operação inexistente', async () => {
      operationsRepo.findOne.mockResolvedValue(null);
      await expect(
        service.update(1043, userId, { notes: 'x' }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
