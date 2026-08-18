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
import { WalletsService } from '../wallets/wallets.service';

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
    private readonly walletsService: WalletsService,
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
   * O filtro por carteira (walletId) age sobre as POSIÇÕES JÁ CALCULADAS,
   * nunca sobre as operations que alimentam calculatePosition. Filtrar
   * operações por carteira antes do cálculo fragmentaria preço médio por um
   * rótulo organizacional — exatamente o que o desenho da Fase 6b evita.
   * Como um par (ativo + custodiante) pertence a uma única carteira, filtrar
   * depois é equivalente e seguro.
   */
  async listPositions(
    userId: string,
    includeZero = false,
    walletId?: string,
  ): Promise<PortfolioPosition[]> {
    const pairs = await this.operations
      .createQueryBuilder('o')
      .select('o.assetId', 'assetId')
      .addSelect('o.custodianId', 'custodianId')
      .where('o.userId = :userId', { userId })
      .groupBy('o.assetId')
      .addGroupBy('o.custodianId')
      .getRawMany<{ assetId: string; custodianId: string }>();

    const walletPairs = walletId
      ? new Set(
          (await this.walletsService.listAssignments(userId, walletId)).map(
            (a) => `${a.assetId}|${a.custodianId}`,
          ),
        )
      : null;

    const positions: PortfolioPosition[] = [];
    for (const pair of pairs) {
      if (
        walletPairs &&
        !walletPairs.has(`${pair.assetId}|${pair.custodianId}`)
      ) {
        continue;
      }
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
