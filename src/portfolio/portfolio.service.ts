import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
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

  /**
   * Continua ESTRITO de propósito: cadastro apagado responde 404 aqui.
   * A rota é a consulta de UM par pedido explicitamente, e devolver o
   * registro apagado como se estivesse ativo seria pior que a recusa. A
   * tolerância vive em `listPositions`, onde o custo de recusar é derrubar
   * a lista inteira por causa de uma linha.
   */
  async getPosition(
    userId: number,
    assetId: number,
    custodianId: number,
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
   *
   * CARREGA ATIVO E CORRETORA COM `withDeleted`, e isso não é detalhe de
   * performance. Antes, cada par chamava `getPosition`, que faz `findOne`
   * SEM soft-deletados e lança 404: uma única corretora apagada com
   * operações derrubava a LISTA INTEIRA com 404, não só a linha dela — e
   * junto o `GET /dashboard/summary`, que consome estas posições
   * (reproduzido em banco de teste em 24/08/2026).
   *
   * A guarda de `CustodiansService.remove` impede casos NOVOS, mas não
   * desfaz o que já foi apagado: a operação continua no banco apontando
   * para a linha soft-deletada. Aqui a posição é fato do ledger, então ela
   * EXISTE mesmo com o cadastro apagado, e some-la seria esconder
   * patrimônio. O `deletedAt` do ativo e da corretora viaja no payload, que
   * é o que permite ao front marcar a linha como cadastro apagado em vez de
   * exibi-la como ativa.
   *
   * As entidades não podem faltar: as duas FKs são RESTRICT, então nenhum
   * hard delete é possível enquanto houver operação. Faltar é estado
   * impossível, e o erro diz isso em vez de sumir com a linha.
   */
  async listPositions(
    userId: number,
    includeZero = false,
  ): Promise<PortfolioPosition[]> {
    const pairs = await this.operations
      .createQueryBuilder('o')
      .select('o.assetId', 'assetId')
      .addSelect('o.custodianId', 'custodianId')
      .where('o.userId = :userId', { userId })
      .groupBy('o.assetId')
      .addGroupBy('o.custodianId')
      .getRawMany<{ assetId: number; custodianId: number }>();

    if (pairs.length === 0) return [];

    const [assets, custodians] = await Promise.all([
      this.assets.find({
        where: { userId, id: In(pairs.map((p) => p.assetId)) },
        withDeleted: true,
      }),
      this.custodians.find({
        where: { userId, id: In(pairs.map((p) => p.custodianId)) },
        withDeleted: true,
      }),
    ]);
    const assetById = new Map(assets.map((a) => [a.id, a]));
    const custodianById = new Map(custodians.map((c) => [c.id, c]));

    const positions: PortfolioPosition[] = [];
    for (const pair of pairs) {
      const asset = assetById.get(pair.assetId);
      const custodian = custodianById.get(pair.custodianId);
      if (!asset || !custodian) {
        throw new Error(
          `Posição órfã: operações do usuário ${userId} referenciam ativo ` +
            `${pair.assetId} / corretora ${pair.custodianId}, que não estão ` +
            'no banco nem entre os apagados. As FKs são RESTRICT, então ' +
            'isso não deveria ser possível.',
        );
      }

      const operations = await this.operations.find({
        where: { userId, assetId: pair.assetId, custodianId: pair.custodianId },
      });
      const position = new PortfolioPosition(
        asset,
        custodian,
        calculatePosition(operations),
      );
      if (includeZero || position.quantity.greaterThan(0)) {
        positions.push(position);
      }
    }

    return positions;
  }
}
