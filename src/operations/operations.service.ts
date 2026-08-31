import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { dataBr, mesBr } from '../common/text/pt-br';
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
import { UpdateOperationDto } from './dto/update-operation.dto';
import {
  CashMovementChange,
  UpdateOperationResult,
} from './dto/update-operation-result.dto';
import { FindOperationsQueryDto } from './dto/find-operations-query.dto';
import {
  calculatePosition,
  findCustodyBreach,
  InsufficientCustodyError,
} from './utils/position-calculator.util';
import { PatrimonySnapshotService } from '../patrimony/patrimony-snapshot.service';
import { AssetClass } from '../assets/entities/asset.entity';
import { conflict, semCampo } from '../common/http/conflict';

/**
 * Ledger de investimentos e, desde o Bloco 3c, a ponte com o caixa: uma
 * operação com `cashAccountId` grava uma TRANSFER vinculada
 * (`transactions.operationId`) na MESMA transação de banco.
 *
 * A edição (`PATCH /operations/:id`) sincroniza esse par nos quatro casos
 * — valor, data, ganhou conta, perdeu conta — na mesma transação. Quem
 * for mexer nela leia o docblock de `writeCashMovement`: edição que não
 * sincronize deixa o saldo da conta errado EM SILÊNCIO.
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
    private readonly snapshots: PatrimonySnapshotService,
  ) {}

  async create(
    userId: number,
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
   * Edição de operação — ESCOPO ESTREITO, e o estreitamento é a decisão.
   *
   * Editável é o que é erro de REGISTRO sobre um fato que aconteceu uma
   * vez: quantidade, preço, taxas, data, observação, e a conta de caixa
   * envolvida. É a mesma distinção do `unpay` dos lançamentos — corrigir o
   * que se anotou errado, não representar um evento novo.
   *
   * NÃO editável, e recusado com a razão escrita no DTO: ativo, corretora
   * e tipo. Mover a linha de par (ativo, corretora) reescreveria DOIS
   * ledgers de uma vez — o par que perdeu a operação e o que a ganhou —, e
   * cada um deles alimenta custódia, preço médio e apuração de IR.
   * Corretora errada se corrige desfazendo e refazendo.
   *
   * Quatro consequências, todas explícitas na resposta porque nenhuma é
   * inferível do objeto editado:
   *
   *   1. O movimento de caixa é sincronizado nos quatro casos do aviso de
   *      `writeCashMovement`, na MESMA transação de banco.
   *   2. A custódia é revalidada sobre a SÉRIE INTEIRA com a operação já
   *      substituída — ver `assertCustodyHolds`.
   *   3. A série de patrimônio e a apuração fiscal ganham aviso; nenhuma é
   *      regravada aqui.
   *   4. Operação vinda de importação é DESVINCULADA do lote.
   */
  async update(
    id: number,
    userId: number,
    dto: UpdateOperationDto,
  ): Promise<UpdateOperationResult> {
    const operation = await this.operations.findOne({ where: { id, userId } });
    if (!operation) throw new NotFoundException('Operação não encontrada');

    const asset = await this.assets.findOne({
      where: { id: operation.assetId, userId },
      withDeleted: true,
    });
    if (!asset) {
      // Estado impossível (a FK é RESTRICT), mas patrimônio não some em
      // silêncio nem no caminho impossível.
      throw new NotFoundException(
        `Operação ${operation.id} aponta para um ativo que não existe`,
      );
    }

    this.assertEditableShape(operation, dto);

    const before = {
      quantity: operation.quantity,
      unitPrice: operation.unitPrice,
      fees: operation.fees,
      operationDate: operation.operationDate,
    };

    // Escrita pela entity carregada: mutação + save(entity), nunca
    // update({ id }) por critério.
    if (dto.quantity !== undefined) {
      operation.quantity = this.toPositiveDecimal(dto.quantity, 'quantity');
    }
    if (dto.unitPrice !== undefined) {
      operation.unitPrice = this.toPositiveDecimal(dto.unitPrice, 'unitPrice');
    }
    if (dto.fees !== undefined) {
      operation.fees = dto.fees === null ? null : new Decimal(dto.fees);
    }
    if (dto.operationDate !== undefined) {
      operation.operationDate = dto.operationDate;
    }
    if (dto.notes !== undefined) operation.notes = dto.notes;

    const ledgerChanged =
      !sameDecimal(before.quantity, operation.quantity) ||
      !sameDecimal(before.unitPrice, operation.unitPrice) ||
      !sameDecimal(before.fees, operation.fees) ||
      before.operationDate !== operation.operationDate;

    await this.assertCustodyHolds(userId, operation, asset.ticker);

    const existingMovement =
      (await this.findCashMovements(userId, [operation.id])).get(
        operation.id,
      ) ?? null;
    const currentAccountId = existingMovement
      ? (existingMovement.accountId ?? existingMovement.destinationAccountId)!
      : null;
    const targetAccountId =
      dto.cashAccountId === undefined ? currentAccountId : dto.cashAccountId;

    // A conta só é revalidada quando MUDA. Manter a que já estava, numa
    // operação cuja data ou valor foi corrigido, não é lançamento novo —
    // e recusar por arquivamento posterior prenderia a correção de um
    // registro antigo, que é justamente para o que a edição existe.
    if (targetAccountId && targetAccountId !== currentAccountId) {
      await this.resolveCashAccount(userId, targetAccountId, operation.type);
    }

    let cashMovementChange = CashMovementChange.NONE;
    let nextFields: ReturnType<typeof this.cashMovementFields> | null = null;

    if (targetAccountId && !existingMovement) {
      cashMovementChange = CashMovementChange.CREATED;
    } else if (!targetAccountId && existingMovement) {
      cashMovementChange = CashMovementChange.REMOVED;
    } else if (targetAccountId && existingMovement) {
      nextFields = this.cashMovementFields(
        operation,
        asset.ticker,
        targetAccountId,
        this.cashAmountOf(operation),
      );
      cashMovementChange = movementDiffers(existingMovement, nextFields)
        ? CashMovementChange.UPDATED
        : CashMovementChange.UNCHANGED;
    }

    // DECISÃO — operação editada é DESVINCULADA do lote, em vez de o
    // desfazer passar a recusar lotes com operação editada.
    //
    // Recusar tiraria a saída do lote INTEIRO por causa de uma linha, e a
    // mensagem não teria o que sugerir: "edite de volta ao valor original"
    // é pedir para o usuário desfazer uma correção que ele fez porque o
    // arquivo estava errado. Desvincular é local e diz a verdade sobre o
    // dado: o valor gravado deixou de ser o que o arquivo dizia e passou a
    // ser o que a pessoa digitou, então ele não é mais do lote.
    //
    // Consequência assumida, e por isso ela sai na resposta: reimportar o
    // mesmo arquivo depois de desfazer traz a linha original de volta, e o
    // dedup por (par, tipo, data, quantidade, preço) NÃO vai casá-la com a
    // editada — justamente porque os valores mudaram. O par vira duas
    // linhas, e quem desvinculou precisa saber disso.
    //
    // Desvincula também quando só o movimento de caixa muda: o desfazer da
    // importação apaga a operação e não sabe de TRANSFER vinculada (a
    // importação nunca cria uma), então uma operação do lote que ganhasse
    // caixa por edição deixaria o movimento órfão no desfazer, com o saldo
    // errado. Edição só de `notes` não desvincula: não contradiz o arquivo.
    const detachedFromImportBatch =
      operation.importBatchId !== null &&
      (ledgerChanged ||
        cashMovementChange === CashMovementChange.CREATED ||
        cashMovementChange === CashMovementChange.UPDATED ||
        cashMovementChange === CashMovementChange.REMOVED);
    if (detachedFromImportBatch) operation.importBatchId = null;

    const saved = await this.dataSource.transaction(async (manager) => {
      const persisted = await manager.getRepository(Operation).save(operation);
      const repo = manager.getRepository(Transaction);

      switch (cashMovementChange) {
        case CashMovementChange.CREATED:
          return this.withCashMovement(
            persisted,
            await this.writeCashMovement(
              manager,
              persisted,
              asset.ticker,
              targetAccountId!,
            ),
          );

        case CashMovementChange.REMOVED:
          await repo.softRemove(existingMovement!);
          return this.withCashMovement(persisted, null);

        case CashMovementChange.UPDATED:
        case CashMovementChange.UNCHANGED: {
          Object.assign(existingMovement!, nextFields);
          return this.withCashMovement(
            persisted,
            await repo.save(existingMovement!),
          );
        }

        default:
          return this.withCashMovement(persisted, null);
      }
    });

    const result = new UpdateOperationResult();
    result.operation = saved;
    result.cashMovementChange = cashMovementChange;
    result.detachedFromImportBatch = detachedFromImportBatch;

    if (ledgerChanged) {
      // O mês mais ANTIGO entre o de antes e o de depois: mover a data
      // para frente deixa obsoleto o mês de origem, não o de destino.
      const from = normalizeToFirstOfMonth(
        before.operationDate < operation.operationDate
          ? before.operationDate
          : operation.operationDate,
      );
      const snapshotStaleWarning = await this.snapshots.ledgerChangeWarning(
        userId,
        from,
      );
      if (snapshotStaleWarning)
        result.snapshotStaleWarning = snapshotStaleWarning;

      const taxAssessmentWarning = taxWarningFor(asset.class, from);
      if (taxAssessmentWarning)
        result.taxAssessmentWarning = taxAssessmentWarning;
    }

    return result;
  }

  /**
   * O DTO já recusa ativo, corretora e tipo. O que sobra para o service é
   * o que depende do tipo da operação EXISTENTE, que o DTO não conhece:
   * quantidade, preço e taxas só existem em compra e venda.
   */
  private assertEditableShape(
    operation: Operation,
    dto: UpdateOperationDto,
  ): void {
    const isTrade =
      operation.type === OperationType.BUY ||
      operation.type === OperationType.SELL;
    if (isTrade) return;

    const tradeOnly = ['quantity', 'unitPrice', 'fees'] as const;
    const informed = tradeOnly.filter((field) => dto[field] !== undefined);
    if (informed.length === 0) return;

    throw new BadRequestException(
      `${informed.join(', ')} só existe em compra e venda, e esta ` +
        `operação é ${operation.type}. Em split, grupamento, bonificação e ` +
        'provento a edição cobre apenas a data e a observação — o resto se ' +
        'corrige excluindo e registrando de novo.',
    );
  }

  /**
   * Custódia revalidada sobre a SÉRIE INTEIRA do par, com a operação
   * editada já SUBSTITUÍDA — nunca sobre o candidato isolado.
   *
   * A diferença não é de rigor, é de resultado. Na criação, a operação
   * nova é a última e basta perguntar se a posição comporta. Na edição, o
   * que se mexe está no MEIO da série: reduzir uma compra de janeiro de
   * 100 para 50 não quebra nada em janeiro e deixa sem lastro uma venda de
   * agosto. Validar só o candidato aprovaria a edição e deixaria o ledger
   * impossível de ler — `calculatePosition` passaria a estourar em toda
   * leitura de portfólio e de apuração, com a causa três passos atrás. É o
   * mesmo cuidado do `assertRemovalKeepsLedgerValid` do desfazer de
   * importação.
   *
   * A mensagem NOMEIA a venda que quebrou. "Não pode" sem dizer qual linha
   * conflita não tem saída: o usuário não tem como descobrir sozinho qual
   * das vendas do ano depende daquela compra.
   */
  private async assertCustodyHolds(
    userId: number,
    edited: Operation,
    ticker: string,
  ): Promise<void> {
    const series = await this.findForPosition(
      userId,
      edited.assetId,
      edited.custodianId,
    );
    const withEdit = series.map((op) => (op.id === edited.id ? edited : op));

    const breach = findCustodyBreach(withEdit);
    if (!breach) return;

    if (breach.operation.id === edited.id) {
      throw new BadRequestException(
        `A edição deixa esta própria venda sem lastro: ${breach.requested.toString()} ` +
          `${ticker} contra ${breach.available.toString()} em custódia nessa ` +
          'corretora na data da operação.',
      );
    }

    throw new BadRequestException(
      `A edição deixaria sem lastro a venda de ${breach.requested.toString()} ` +
        `${ticker} de ${dataBr(breach.operation.operationDate)} (operação ` +
        `${breach.operation.id}): sobrariam ${breach.available.toString()} em ` +
        'custódia nessa corretora naquela data. Custódia e preço médio são ' +
        'calculados replicando o ledger inteiro, então mexer numa operação ' +
        'antiga muda o que as posteriores encontram. Corrija ou exclua essa ' +
        'venda antes de reduzir esta operação.',
    );
  }

  /**
   * A conta precisa existir, ser do usuário e estar ativa — mesma regra de
   * qualquer lançamento novo. E a operação precisa ser de compra ou venda.
   */
  private async resolveCashAccount(
    userId: number,
    cashAccountId: number,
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
      throw conflict(
        `A conta "${account.name}" está arquivada e não aceita ` +
          'lançamentos novos. Desarquive-a ou escolha outra.',
        'cashAccountId',
      );
    }
    return account;
  }

  /**
   * ================================================================
   * AVISO PARA QUEM MEXER NA SINCRONIZAÇÃO DO MOVIMENTO
   * ================================================================
   *
   * Três caminhos gravam ou apagam este par: `create`, `update` e
   * `remove`. A edição PRECISA cobrir os quatro casos, não só o óbvio:
   *
   *   1. Mudou quantidade, preço ou taxas  -> recalcular o `amount`.
   *   2. Mudou a data                      -> recalcular `paidAt`,
   *                                           `dueDate` e `competenceDate`.
   *   3. Ganhou `cashAccountId` (não tinha) -> CRIAR o movimento.
   *   4. Perdeu `cashAccountId` (tinha)     -> REMOVER o movimento.
   *
   * Os quatro estão em `update`, e o resultado de cada edição sai no
   * `cashMovementChange` da resposta. Tudo na MESMA transação de banco da
   * operação, como em `create` e `remove`. Editar a operação sem isso deixa o saldo da conta errado EM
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
    cashAccountId: number,
  ): Promise<Transaction> {
    const amount = this.cashAmountOf(operation);

    const repo = manager.getRepository(Transaction);
    const movement = repo.create({
      userId: operation.userId,
      type: TransactionKind.TRANSFER,
      status: TransactionStatus.PAID,
      categoryId: null,
      categoryNameSnapshot: null,
      operationId: operation.id,
      parentTransactionId: null,
      installmentNumber: 1,
      installmentTotal: 1,
      installmentPlanAmount: null,
      notes: null,
      ...this.cashMovementFields(operation, ticker, cashAccountId, amount),
    });

    return repo.save(movement);
  }

  /**
   * Os campos que DEPENDEM da operação — valor, direção, conta e as três
   * datas. Um lugar só, usado pela criação e pela edição: são exatamente
   * os quatro casos do aviso acima, e mantê-los em duas listas seria a
   * forma mais fácil de a edição esquecer de mexer numa data.
   */
  private cashMovementFields(
    operation: Operation,
    ticker: string,
    cashAccountId: number,
    amount: Decimal,
  ) {
    return {
      amount,
      description: describeCashMovement(operation, ticker),
      ...cashMovementSides(operation.type, cashAccountId),
      competenceDate: normalizeToFirstOfMonth(operation.operationDate),
      dueDate: operation.operationDate,
      paidAt: new Date(`${operation.operationDate}T12:00:00.000Z`),
    };
  }

  /** Valor financeiro efetivo, com o erro de regra virando 400. */
  private cashAmountOf(operation: Operation): Decimal {
    try {
      return calculateCashMovementAmount(operation);
    } catch (error) {
      if (error instanceof InvalidCashMovementError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  async findAll(
    userId: number,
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
    id: number,
    userId: number,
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
  async remove(id: number, userId: number): Promise<void> {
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
    userId: number,
    operationIds: number[],
  ): Promise<Map<number, Transaction>> {
    if (operationIds.length === 0) return new Map();

    const movements = await this.transactions.find({
      where: { userId, operationId: In(operationIds) },
    });

    const byOperation = new Map<number, Transaction>();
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
    userId: number,
    assetId: number,
    custodianId: number,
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
            'A proporção do desdobramento não pode ter os dois lados ' +
              'iguais: 1:1 não muda a quantidade.',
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

/** Igualdade de Decimal tolerando null dos dois lados. */
function sameDecimal(a: Decimal | null, b: Decimal | null): boolean {
  if (a === null || b === null) return a === b;
  return a.equals(b);
}

/**
 * O movimento mudou de verdade? Compara exatamente o que a edição pode
 * ter mexido — valor, direção/conta e as três datas. Sem isso, uma edição
 * só de `notes` responderia UPDATED e o front marcaria o caixa como
 * alterado sem nada ter mudado nele.
 */
function movementDiffers(
  movement: Transaction,
  next: {
    amount: Decimal;
    accountId: number | null;
    destinationAccountId: number | null;
    competenceDate: string;
    dueDate: string;
    paidAt: Date;
  },
): boolean {
  return (
    !movement.amount.equals(next.amount) ||
    movement.accountId !== next.accountId ||
    movement.destinationAccountId !== next.destinationAccountId ||
    String(movement.competenceDate) !== next.competenceDate ||
    String(movement.dueDate) !== next.dueDate ||
    movement.paidAt?.getTime() !== next.paidAt.getTime()
  );
}

/**
 * NÃO É INVALIDAÇÃO DE CACHE, e a distinção importa para quem for mexer
 * nisto: `tax_monthly_assessments` é reescrita a cada consulta
 * (`TaxService.recalculate` replica o ledger inteiro e remove os meses que
 * deixaram de ter venda), então não existe linha velha para apagar aqui —
 * apagá-la seria escrever no banco para reescrever o mesmo valor no
 * próximo GET.
 *
 * O que NÃO é automático é a pessoa: uma edição retroativa muda o ganho do
 * mês e, pelo prejuízo compensável, o de TODOS os meses seguintes. Se o
 * DARF daquele mês já foi pago, o número mudou depois do pagamento e nada
 * no sistema diria. O aviso é a parte que falta.
 */
function taxWarningFor(
  assetClass: AssetClass,
  fromMonth: string,
): string | undefined {
  const label =
    assetClass === AssetClass.ACAO || assetClass === AssetClass.BDR
      ? 'de ações/BDR'
      : assetClass === AssetClass.CRIPTO
        ? 'de cripto'
        : null;
  if (!label) return undefined;

  return (
    `A apuração ${label} de ${mesBr(fromMonth)} e de todos os meses ` +
    'seguintes mudou: o preço médio e o prejuízo compensável são ' +
    'recalculados a partir do ledger, e a edição entra na base de cálculo ' +
    'do mês dela em diante. Não é preciso recalcular nada (a apuração é ' +
    'refeita a cada consulta), mas se o DARF de algum desses meses já foi ' +
    'pago, confira o relatório fiscal do ano — o valor devido pode ter ' +
    'mudado depois do pagamento.'
  );
}
