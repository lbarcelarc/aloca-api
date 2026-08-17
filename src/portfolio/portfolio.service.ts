import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import {
  calculatePosition,
  Position,
} from '../operations/utils/position-calculator.util';

export interface PortfolioPosition extends Position {
  asset: Asset;
  custodian: Custodian;
}

@Injectable()
export class PortfolioService {
  constructor(
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
  ) {}

  async getPosition(
    userId: string,
    assetId: string,
    custodianId: string,
  ): Promise<PortfolioPosition> {
    const [asset, custodian] = await Promise.all([
      this.assets.findOne({ where: { id: assetId, userId } }),
      this.custodians.findOne({ where: { id: custodianId, userId } }),
    ]);
    if (!asset) throw new NotFoundException('Ativo não encontrado');
    if (!custodian) {
      throw new NotFoundException('Corretora/custodiante não encontrada');
    }

    const operations = await this.operations.find({
      where: { userId, assetId, custodianId },
    });
    const position = calculatePosition(operations);

    return { asset, custodian, ...position };
  }

  async listPositions(
    userId: string,
    includeZero = false,
  ): Promise<PortfolioPosition[]> {
    const pairs = await this.operations
      .createQueryBuilder('o')
      .select('o.assetId', 'assetId')
      .addSelect('o.custodianId', 'custodianId')
      .where('o.userId = :userId', { userId })
      .groupBy('o.assetId')
      .addGroupBy('o.custodianId')
      .getRawMany<{ assetId: string; custodianId: string }>();

    const positions: PortfolioPosition[] = [];
    for (const pair of pairs) {
      const position = await this.getPosition(
        userId,
        pair.assetId,
        pair.custodianId,
      );
      if (includeZero || position.quantity.greaterThan(0)) {
        positions.push(position);
      }
    }

    return positions;
  }
}
