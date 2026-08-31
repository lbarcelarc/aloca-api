import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { contar } from '../common/text/pt-br';
import { QueryFailedError, Repository } from 'typeorm';
import { Asset } from './entities/asset.entity';
import { Operation } from '../operations/entities/operation.entity';
import { CreateAssetDto } from './dto/create-asset.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';
import { conflict, semCampo } from '../common/http/conflict';

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class AssetsService {
  constructor(
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
  ) {}

  async create(userId: number, dto: CreateAssetDto): Promise<Asset> {
    const asset = this.assets.create({ ...dto, userId });
    try {
      return await this.assets.save(asset);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Já existe um ativo com esse ticker/classe para esse usuário',
          'ticker',
        );
      }
      throw error;
    }
  }

  findAll(userId: number): Promise<Asset[]> {
    return this.assets.find({ where: { userId }, order: { ticker: 'ASC' } });
  }

  async findOne(id: number, userId: number): Promise<Asset> {
    const asset = await this.assets.findOne({ where: { id, userId } });
    if (!asset) throw new NotFoundException('Ativo não encontrado');
    return asset;
  }

  async update(
    id: number,
    userId: number,
    dto: UpdateAssetDto,
  ): Promise<Asset> {
    const asset = await this.findOne(id, userId);
    Object.assign(asset, dto);
    return this.assets.save(asset);
  }

  /**
   * Exclusão só de ativo SEM operação, 409 com vínculo — mesma guarda e
   * mesma forma de recusa de `CustodiansService.remove`, e pela mesma
   * razão: `operations.assetId` é FK RESTRICT, mas soft delete é UPDATE de
   * `deletedAt` e não dispara FK nenhuma. O ativo sumia das leituras e as
   * operações dele continuavam no banco apontando para a linha apagada.
   *
   * Aqui há um vínculo só: nada mais no sistema referencia `assets`
   * (renda fixa não tem ativo, e as carteiras saíram no Bloco 1). Se
   * aparecer outro, ele entra nesta contagem — não num filtro novo em
   * outro lugar.
   */
  async remove(id: number, userId: number): Promise<void> {
    const asset = await this.findOne(id, userId);

    const operationCount = await this.operations.count({
      where: { userId, assetId: id },
    });
    if (operationCount > 0) {
      throw conflict(
        `"${asset.ticker}" tem ${contar(operationCount, 'operação', 'operações')} ` +
          'e não pode ser excluído — a custódia e o preço médio são calculados por ' +
          'ativo, e o histórico ficaria apontando para um ativo que não ' +
          'existe mais. Exclua as operações dele antes.',
        semCampo('tem-historico'),
      );
    }

    // softRemove(entity), nunca softDelete({id}): a exclusão pela entity
    // carregada passa pela validação e pelos hooks de entidade do TypeORM.
    await this.assets.softRemove(asset);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error as unknown as { code?: string }).code === UNIQUE_VIOLATION
  );
}
