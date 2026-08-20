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

/**
 * Classe (e não interface) pelo mesmo motivo de Position: a escala de saída
 * é declarada na classe e só sobrevive em instância. Herdar de Position traz
 * as escalas declaradas lá (quantidade 8, preço 8, custo 2).
 */
export class PortfolioPosition extends Position {
  asset: Asset;
  custodian: Custodian;

  constructor(asset: Asset, custodian: Custodian, position: Position) {
    super(position.quantity, position.avgPrice, position.totalCost);
    this.asset = asset;
    this.custodian = custodian;
  }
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

    return new PortfolioPosition(asset, custodian, position);
  }

  /**
   * Posições de todo o usuário, sem recorte organizacional nenhum: posição é
   * FATO (o que a corretora guarda, com que preço médio). Quando existiu um
   * eixo de rótulo no produto — as carteiras da Fase 6b —, o recorte foi
   * aplicado DEPOIS, sobre as posições já calculadas, e nunca aqui dentro.
   *
   * Vale registrar o motivo, porque ele sobrevive à feature: manter o recorte
   * fora daqui é o que impede o módulo do fato de depender do módulo do
   * rótulo, e é o que mantinha o grafo de módulos sem ciclo.
   */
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
