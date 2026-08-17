import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Custodian } from './entities/custodian.entity';
import { CreateCustodianDto } from './dto/create-custodian.dto';
import { UpdateCustodianDto } from './dto/update-custodian.dto';

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class CustodiansService {
  constructor(
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
  ) {}

  async create(userId: string, dto: CreateCustodianDto): Promise<Custodian> {
    const custodian = this.custodians.create({ ...dto, userId });
    try {
      return await this.custodians.save(custodian);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'Já existe uma corretora/custodiante com esse nome',
        );
      }
      throw error;
    }
  }

  findAll(userId: string): Promise<Custodian[]> {
    return this.custodians.find({ where: { userId }, order: { name: 'ASC' } });
  }

  async findOne(id: string, userId: string): Promise<Custodian> {
    const custodian = await this.custodians.findOne({ where: { id, userId } });
    if (!custodian)
      throw new NotFoundException('Corretora/custodiante não encontrada');
    return custodian;
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateCustodianDto,
  ): Promise<Custodian> {
    const custodian = await this.findOne(id, userId);
    Object.assign(custodian, dto);
    try {
      return await this.custodians.save(custodian);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'Já existe uma corretora/custodiante com esse nome',
        );
      }
      throw error;
    }
  }

  async remove(id: string, userId: string): Promise<void> {
    await this.findOne(id, userId);
    await this.custodians.softDelete({ id, userId });
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error as unknown as { code?: string }).code === UNIQUE_VIOLATION
  );
}
