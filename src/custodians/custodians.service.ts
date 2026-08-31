import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Custodian } from './entities/custodian.entity';
import { Operation } from '../operations/entities/operation.entity';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { CreateCustodianDto } from './dto/create-custodian.dto';
import { UpdateCustodianDto } from './dto/update-custodian.dto';
import { conflict, semCampo } from '../common/http/conflict';

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class CustodiansService {
  constructor(
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(FixedIncomeApplication)
    private readonly fixedIncome: Repository<FixedIncomeApplication>,
  ) {}

  async create(userId: number, dto: CreateCustodianDto): Promise<Custodian> {
    const custodian = this.custodians.create({ ...dto, userId });
    try {
      return await this.custodians.save(custodian);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Já existe uma corretora/custodiante com esse nome',
          'name',
        );
      }
      throw error;
    }
  }

  findAll(userId: number): Promise<Custodian[]> {
    return this.custodians.find({ where: { userId }, order: { name: 'ASC' } });
  }

  async findOne(id: number, userId: number): Promise<Custodian> {
    const custodian = await this.custodians.findOne({ where: { id, userId } });
    if (!custodian)
      throw new NotFoundException('Corretora/custodiante não encontrada');
    return custodian;
  }

  async update(
    id: number,
    userId: number,
    dto: UpdateCustodianDto,
  ): Promise<Custodian> {
    const custodian = await this.findOne(id, userId);
    Object.assign(custodian, dto);
    try {
      return await this.custodians.save(custodian);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Já existe uma corretora/custodiante com esse nome',
          'name',
        );
      }
      throw error;
    }
  }

  /**
   * Exclusão só de corretora SEM vínculo. Com operação ou aplicação de
   * renda fixa, 409 — mesma forma de recusa que contas e categorias já
   * usam, e aqui a razão é a mais forte das três.
   *
   * As FKs de `operations.custodianId` e
   * `fixed_income_applications.custodianId` são RESTRICT, mas RESTRICT não
   * defende nada aqui: `softDelete`/`softRemove` é UPDATE de `deletedAt`,
   * não DELETE, e nenhuma FK dispara. A corretora sumia das leituras
   * enquanto as operações dela continuavam no banco apontando para uma
   * linha que o TypeORM não devolve mais — e a tela de posições inteira
   * passava a responder 404, não só a linha daquela corretora (ver o
   * docblock de `PortfolioService.listPositions`).
   *
   * O predicado é de EXISTÊNCIA: `count` do TypeORM já ignora o que foi
   * soft-deletado, então operação apagada não prende a corretora, e
   * nenhuma regra precisa ser revisitada a cada status novo.
   *
   * NÃO há saída por arquivamento como em contas e categorias: corretora
   * não tem `archivedAt`. Quem quiser tirá-la da seleção sem perder o
   * histórico não tem para onde ir hoje — a mensagem diz isso em vez de
   * apontar um caminho que não existe.
   */
  async remove(id: number, userId: number): Promise<void> {
    const custodian = await this.findOne(id, userId);

    const [operationCount, fixedIncomeCount] = await Promise.all([
      this.operations.count({ where: { userId, custodianId: id } }),
      this.fixedIncome.count({ where: { userId, custodianId: id } }),
    ]);

    if (operationCount > 0 || fixedIncomeCount > 0) {
      const partes: string[] = [];
      if (operationCount > 0) partes.push(`${operationCount} operação(ões)`);
      if (fixedIncomeCount > 0) {
        partes.push(`${fixedIncomeCount} aplicação(ões) de renda fixa`);
      }
      throw conflict(
        `"${custodian.name}" tem ${partes.join(' e ')} e não pode ser ` +
          'excluída — a custódia e o preço médio são calculados por ' +
          'corretora, e o histórico ficaria apontando para uma corretora ' +
          'que não existe mais. Transfira ou exclua o que está nela antes.',
        semCampo('tem-historico'),
      );
    }

    // softRemove(entity), nunca softDelete({id}): a exclusão pela entity
    // carregada passa pela validação e pelos hooks de entidade do TypeORM.
    await this.custodians.softRemove(custodian);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error as unknown as { code?: string }).code === UNIQUE_VIOLATION
  );
}
