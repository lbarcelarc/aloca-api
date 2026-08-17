import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Asset } from './entities/asset.entity';
import { CreateAssetDto } from './dto/create-asset.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class AssetsService {
  constructor(
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
  ) {}

  async create(userId: string, dto: CreateAssetDto): Promise<Asset> {
    const asset = this.assets.create({ ...dto, userId });
    try {
      return await this.assets.save(asset);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'Já existe um ativo com esse ticker/classe para esse usuário',
        );
      }
      throw error;
    }
  }

  findAll(userId: string): Promise<Asset[]> {
    return this.assets.find({ where: { userId }, order: { ticker: 'ASC' } });
  }

  async findOne(id: string, userId: string): Promise<Asset> {
    const asset = await this.assets.findOne({ where: { id, userId } });
    if (!asset) throw new NotFoundException('Ativo não encontrado');
    return asset;
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateAssetDto,
  ): Promise<Asset> {
    const asset = await this.findOne(id, userId);
    Object.assign(asset, dto);
    return this.assets.save(asset);
  }

  async remove(id: string, userId: string): Promise<void> {
    await this.findOne(id, userId);
    await this.assets.softDelete({ id, userId });
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error as unknown as { code?: string }).code === UNIQUE_VIOLATION
  );
}
