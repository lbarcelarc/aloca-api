import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Operation, OperationType } from './entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { Account } from '../accounts/entities/account.entity';
import {
  Transaction,
  TransactionKind,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';
import { normalizeToFirstOfMonth } from '../transactions/utils/date.util';
import {
  CashMovementDirection,
  OperationCashMovement,
} from './dto/operation-cash-movement.dto';
import {
  calculateCashMovementAmount,
  cashMovementSides,
  describeCashMovement,
  InvalidCashMovementError,
} from './utils/cash-movement.util';
import { CreateOperationDto } from './dto/create-operation.dto';
import { FindOperationsQueryDto } from './dto/find-operations-query.dto';
import {
  calculatePosition,
  InsufficientCustodyError,
} from './utils/position-calculator.util';

/**
 * Ledger de investimentos e, desde o Bloco 3c, a ponte com o caixa: uma
 * operação com `cashAccountId` grava uma TRANSFER vinculada
 * (`transactions.operationId`) na MESMA transação de banco.
 *
 * **Quem for criar o `PATCH /operations/:id` (que ainda não existe) leia o
 * aviso no docblock de `writeCashMovement` antes.** Edição que não
 * sincronize o movimento deixa o saldo da conta errado em silêncio.
 */
export type OperationWithCashMovement = Operation & {
  cashMovement: OperationCashMovement | null;
};

@Injectable()
export class OperationsService {
  constructor(
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    private readonly dataSource: DataSource,
  ) {}

  async create(
    userId: string,
    dto: CreateOperationDto,
  ): Promise<OperationWithCashMovement> {
    const [asset, custodian] = await Promise.all([
      this.assets.findOne({ where: { id: dto.assetId, userId } }),
      this.custodians.findOne({ where: { id: dto.custodianId, userId } }),
    ]);
    if (!asset) throw new NotFoundException('Ativo não encontrado');
    if (!custodian) {
      throw new NotFoundException('Corretora/custodiante não encontrada');
    }

    const fields = this.parseFields(dto);

    const candidate = this.operations.create({
      userId,
      assetId: dto.assetId,
      custodianId: dto.custodianId,
      type: dto.type,
      operationDate: dto.operationDate,
      notes: dto.notes ?? null,
      createdAt: new Date(),
      ...fields,
    });

    const existing = await this.findForPosition(
      userId,
      dto.assetId,
      dto.custodianId,
    );

    try {
      calculatePosition([...existing, candidate]);
    } catch (error) {
      if (error instanceof InsufficientCustodyError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const account = dto.cashAccountId
      ? await this.resolveCashAccount(userId, dto.cashAccountId, dto.type)
      : null;

    if (!account) {
      const saved = await this.operations.save(candidate);
      return this.withCashMovement(saved, null);
    }

    // Operação e movimento de caixa nascem na MESMA transação de banco.
    // Em dois commits, uma falha no segundo deixaria a compra registrada
    // no portfólio sem o débito na conta — que é exatamente o furo que
    // este bloco veio fechar, agora de forma intermitente e mais difícil
    // de perceber.
    return this.dataSource.transaction(async (manager) => {
      const saved = await manager.getRepository(Operation).save(candidate);
      const movement = await this.writeCashMovement(
        manager,
        saved,
        asset.ticker,
        account.id,
      );
      return this.withCashMovement(saved, movement);
    });
  }

  /**
   * A conta precisa existir, ser do usuário e estar ativa — mesma regra de
   * qualquer lançamento novo. E a operação precisa ser de compra ou venda.
   */
  private async resolveCashAccount(
    userId: string,
    cashAccountId: string,
    type: OperationType,
  ): Promise<Account> {
    if (type !== OperationType.BUY && type !== OperationType.SELL) {
      throw new BadRequestException(
        'Só compra e venda movimentam caixa. Dividendo e JCP creditam ' +
          'dinheiro NOVO na conta, que não é o mesmo dinheiro mudando de ' +
          'lugar — representá-los é decisão de outra rodada.',
      );
    }

    const account = await this.accounts.findOne({
      where: { id: cashAccountId, userId },
    });
    if (!account) throw new NotFoundException('Conta não encontrada');
    if (account.archivedAt) {
      throw new ConflictException(
        `A conta "${account.name}" está arquivada e não aceita ` +
          'lançamentos novos. Desarquive-a ou escolha outra.',
      );
    }
    return account;
  }

  /**
   * ================================================================
   * AVISO PARA QUEM FOR CONSTRUIR O `PATCH /operations/:id`
   * ================================================================
   *
   * O endpoint de EDIÇÃO de operação não existe (só POST, GET e DELETE), e
   * é por isso que a sincronização do movimento de caixa só aparece em
   * `create` e `remove`. Não é esquecimento: hoje não há caminho de
   * edição, então o par não tem como divergir.
   *
   * No dia em que a edição existir, ela PRECISA sincronizar o movimento —
   * e sincronizar significa os quatro casos, não só o óbvio:
   *
   *   1. Mudou quantidade, preço ou taxas  -> recalcular o `amount`.
   *   2. Mudou a data                      -> recalcular `paidAt`,
   *                                           `dueDate` e `competenceDate`.
   *   3. Ganhou `cashAccountId` (não tinha) -> CRIAR o movimento.
   *   4. Perdeu `cashAccountId` (tinha)     -> REMOVER o movimento.
   *
   * Tudo na MESMA transação de banco da operação, como em `create` e
   * `remove`. Editar a operação sem isso deixa o saldo da conta errado EM
   * SILÊNCIO — nada falha, nada avisa, e o número só é desmentido por
   * alguém que confira o extrato do banco à mão. É a pior classe de erro
   * deste projeto, e a que a ponte inteira existe para eliminar.
   *
   * O valor NUNCA é recalculado por fora: `cash-movement.util.ts` é a
   * ÚNICA fonte do cálculo (`calculateCashMovementAmount` para o valor,
   * `cashMovementSides` para a direção). Reimplementar a fórmula na
   * edição é como o caixa e o portfólio voltam a discordar — em especial
   * a parte das taxas, que somam na compra e subtraem na venda, e que não
   * é a base de custo da posição.
   *
   * ================================================================
   *
   * Grava a TRANSFER vinculada. É TRANSFER e nunca EXPENSE: aportar não é
   * gastar, e uma despesa aqui tornaria o relatório de gasto por categoria
   * inutilizável em qualquer mês com aporte.
   *
   * Nasce PAID com `paidAt` na data da operação: operação é fato
   * consumado, e uma transferência PENDING não moveria saldo nenhum —
   * o débito não apareceria, que é o estado que se quer sair.
   */
  private async writeCashMovement(
    manager: EntityManager,
    operation: Operation,
    ticker: string,
    cashAccountId: string,
  ): Promise<Transaction> {
    let amount: Decimal;
    try {
      amount = calculateCashMovementAmount(operation);
    } catch (error) {
      if (error instanceof InvalidCashMovementError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const repo = manager.getRepository(Transaction);
    const movement = repo.create({
      userId: operation.userId,
      type: TransactionKind.TRANSFER,
      status: TransactionStatus.PAID,
      amount,
      description: describeCashMovement(operation, ticker),
      categoryId: null,
      categoryNameSnapshot: null,
      ...cashMovementSides(operation.type, cashAccountId),
      operationId: operation.id,
      competenceDate: normalizeToFirstOfMonth(operation.operationDate),
      dueDate: operation.operationDate,
      paidAt: new Date(`${operation.operationDate}T12:00:00.000Z`),
      parentTransactionId: null,
      installmentNumber: 1,
      installmentTotal: 1,
      installmentPlanAmount: null,
      notes: null,
    });

    return repo.save(movement);
  }

  async findAll(
    userId: string,
    query: FindOperationsQueryDto,
  ): Promise<OperationWithCashMovement[]> {
    const qb = this.operations
      .createQueryBuilder('o')
      .where('o.userId = :userId', { userId })
      .orderBy('o.operationDate', 'DESC')
      .addOrderBy('o.createdAt', 'DESC');

    if (query.assetId) {
      qb.andWhere('o.assetId = :assetId', { assetId: query.assetId });
    }
    if (query.custodianId) {
      qb.andWhere('o.custodianId = :custodianId', {
        custodianId: query.custodianId,
      });
    }
    if (query.type) {
      qb.andWhere('o.type = :type', { type: query.type });
    }

    const operations = await qb.getMany();
    const movements = await this.findCashMovements(
      userId,
      operations.map((o) => o.id),
    );
    return operations.map((o) =>
      this.withCashMovement(o, movements.get(o.id) ?? null),
    );
  }

  async findOne(
    id: string,
    userId: string,
  ): Promise<OperationWithCashMovement> {
    const op = await this.operations.findOne({ where: { id, userId } });
    if (!op) throw new NotFoundException('Operação não encontrada');
    const movements = await this.findCashMovements(userId, [op.id]);
    return this.withCashMovement(op, movements.get(op.id) ?? null);
  }

  /**
   * Excluir a operação exclui o movimento de caixa junto, na MESMA
   * transação. A linha vinculada pertence à operação: deixá-la para trás
   * manteria um débito na conta por uma compra que não existe mais, e o
   * saldo ficaria errado sem nada acusar.
   *
   * A FK é CASCADE, mas não resolve isto: `softRemove` não dispara FK
   * nenhuma. A exclusão do par é explícita, aqui.
   */
  async remove(id: string, userId: string): Promise<void> {
    const operation = await this.findOne(id, userId);

    await this.dataSource.transaction(async (manager) => {
      const movements = await manager.getRepository(Transaction).find({
        where: { operationId: operation.id, userId },
      });
      if (movements.length > 0) {
        // softRemove(entity), nunca softDelete por critério.
        await manager.getRepository(Transaction).softRemove(movements);
      }
      await manager.getRepository(Operation).softRemove(operation);
    });
  }

  /**
   * Movimentos de caixa das operações informadas, indexados por
   * `operationId`. Um SELECT a mais por listagem, em vez de uma relação
   * `OneToOne` na entity: a relação faria `Transaction` importar
   * `Operation`, que precisa importar `Transaction` — import circular
   * entre entidades, que o TypeORM tolera mas que quebra de formas
   * difíceis de diagnosticar.
   */
  async findCashMovements(
    userId: string,
    operationIds: string[],
  ): Promise<Map<string, Transaction>> {
    if (operationIds.length === 0) return new Map();

    const movements = await this.transactions.find({
      where: { userId, operationId: In(operationIds) },
    });

    const byOperation = new Map<string, Transaction>();
    for (const movement of movements) {
      if (movement.operationId) byOperation.set(movement.operationId, movement);
    }
    return byOperation;
  }

  private withCashMovement(
    operation: Operation,
    movement: Transaction | null,
  ): OperationWithCashMovement {
    let cashMovement: OperationCashMovement | null = null;

    if (movement) {
      cashMovement = new OperationCashMovement();
      cashMovement.transactionId = movement.id;
      // Numa compra a conta está na origem; numa venda, no destino — o
      // outro lado é o investimento, que não é conta nenhuma.
      cashMovement.accountId = (movement.accountId ??
        movement.destinationAccountId)!;
      cashMovement.direction = movement.accountId
        ? CashMovementDirection.DEBIT
        : CashMovementDirection.CREDIT;
      cashMovement.amount = movement.amount;
      cashMovement.paidAt = movement.paidAt;
    }

    return Object.assign(operation, { cashMovement });
  }

  /** Busca as operations de um par (assetId, custodianId), prontas para calculatePosition. */
  findForPosition(
    userId: string,
    assetId: string,
    custodianId: string,
  ): Promise<Operation[]> {
    return this.operations.find({ where: { userId, assetId, custodianId } });
  }

  private parseFields(dto: CreateOperationDto) {
    switch (dto.type) {
      case OperationType.BUY:
      case OperationType.SELL: {
        const quantity = this.toPositiveDecimal(dto.quantity, 'quantity');
        const unitPrice = this.toPositiveDecimal(dto.unitPrice, 'unitPrice');
        const fees = dto.fees ? new Decimal(dto.fees) : null;
        return {
          quantity,
          unitPrice,
          fees,
          splitRatioFrom: null,
          splitRatioTo: null,
          bonusQuantity: null,
          bonusCostValue: null,
          totalAmount: null,
        };
      }

      case OperationType.SPLIT:
      case OperationType.REVERSE_SPLIT: {
        if (dto.splitRatioFrom === dto.splitRatioTo) {
          throw new BadRequestException(
            'splitRatioFrom e splitRatioTo não podem ser iguais',
          );
        }
        return {
          quantity: null,
          unitPrice: null,
          fees: null,
          splitRatioFrom: dto.splitRatioFrom!,
          splitRatioTo: dto.splitRatioTo!,
          bonusQuantity: null,
          bonusCostValue: null,
          totalAmount: null,
        };
      }

      case OperationType.BONUS: {
        const bonusQuantity = this.toPositiveDecimal(
          dto.bonusQuantity,
          'bonusQuantity',
        );
        const bonusCostValue = dto.bonusCostValue
          ? new Decimal(dto.bonusCostValue)
          : null;
        return {
          quantity: null,
          unitPrice: null,
          fees: null,
          splitRatioFrom: null,
          splitRatioTo: null,
          bonusQuantity,
          bonusCostValue,
          totalAmount: null,
        };
      }

      case OperationType.DIVIDEND:
      case OperationType.JCP: {
        const totalAmount = this.toPositiveDecimal(
          dto.totalAmount,
          'totalAmount',
        );
        return {
          quantity: null,
          unitPrice: null,
          fees: null,
          splitRatioFrom: null,
          splitRatioTo: null,
          bonusQuantity: null,
          bonusCostValue: null,
          totalAmount,
        };
      }
    }
  }

  private toPositiveDecimal(value: string | undefined, field: string): Decimal {
    const decimal = new Decimal(value ?? 0);
    if (decimal.lessThanOrEqualTo(0)) {
      throw new BadRequestException(`${field} deve ser maior que zero`);
    }
    return decimal;
  }
}
