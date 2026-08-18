import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Operation, OperationType } from './entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { WalletsService } from '../wallets/wallets.service';
import { CreateOperationDto } from './dto/create-operation.dto';
import { FindOperationsQueryDto } from './dto/find-operations-query.dto';
import {
  calculatePosition,
  InsufficientCustodyError,
} from './utils/position-calculator.util';

@Injectable()
export class OperationsService {
  constructor(
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    private readonly walletsService: WalletsService,
  ) {}

  async create(userId: string, dto: CreateOperationDto): Promise<Operation> {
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

    // A atribuição de carteira acontece depois da validação de custódia, de
    // propósito: a carteira é rótulo do par, e não deve ser criada para uma
    // operação que vai ser recusada. dto.walletId só vale na primeira
    // operação do par — depois disso, trocar de carteira é transferência
    // explícita (ver WalletsService.ensureAssignment).
    await this.walletsService.ensureAssignment(
      userId,
      dto.assetId,
      dto.custodianId,
      dto.walletId,
    );

    return this.operations.save(candidate);
  }

  findAll(userId: string, query: FindOperationsQueryDto): Promise<Operation[]> {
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
    if (query.walletId) {
      // A carteira vive no par (ativo + custodiante), não na operação —
      // filtrar por ela é filtrar pelas posições atribuídas àquela carteira.
      qb.andWhere(
        `EXISTS (SELECT 1 FROM position_wallet_assignments a
                  WHERE a."userId" = o."userId"
                    AND a."assetId" = o."assetId"
                    AND a."custodianId" = o."custodianId"
                    AND a."walletId" = :walletId)`,
        { walletId: query.walletId },
      );
    }

    return qb.getMany();
  }

  async findOne(id: string, userId: string): Promise<Operation> {
    const op = await this.operations.findOne({ where: { id, userId } });
    if (!op) throw new NotFoundException('Operação não encontrada');
    return op;
  }

  async remove(id: string, userId: string): Promise<void> {
    const operation = await this.findOne(id, userId);
    // softRemove(entity) em vez de softDelete({id}): exclusão por critério é
    // query builder puro, não emite evento de entity e portanto não geraria
    // log de auditoria (ver audit/audit.subscriber.ts).
    await this.operations.softRemove(operation);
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
