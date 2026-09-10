import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, IsNull, Not, Repository } from 'typeorm';
import { Category } from './entities/category.entity';
import { Transaction } from './entities/transaction.entity';
import { Budget } from '../budgets/entities/budget.entity';
import { RecurrencesService } from '../recurrences/recurrences.service';
import { contar } from '../common/text/pt-br';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { DEFAULT_CATEGORIES } from './default-categories';
import { conflict, semCampo } from '../common/http/conflict';

@Injectable()
export class CategoriesService {
  constructor(
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    @InjectRepository(Budget)
    private readonly budgets: Repository<Budget>,
    private readonly recurrences: RecurrencesService,
  ) {}

  /**
   * Semeia as categorias da conta nova. Aceita um EntityManager para
   * participar da transação do cadastro (ver `AuthService.register`): as
   * linhas são gravadas pelo mesmo queryRunner do usuário e da carteira
   * Principal, então ou nasce tudo, ou não nasce nada. Usuário sem
   * categoria é o mesmo tipo de estado quebrado que usuário sem carteira.
   *
   * Um único `save(array)` — o TypeORM emite um INSERT multi-linha, não 17
   * idas ao banco.
   */
  createDefaults(userId: number, manager?: EntityManager): Promise<Category[]> {
    const repo = manager ? manager.getRepository(Category) : this.categories;
    const seeds = DEFAULT_CATEGORIES.map((seed) =>
      repo.create({
        userId,
        name: seed.name,
        type: seed.type,
        isDefault: true,
        // Cor é escolha estética do dono — ver default-categories.ts.
        color: null,
        icon: null,
      }),
    );
    return repo.save(seeds);
  }

  async create(userId: number, dto: CreateCategoryDto): Promise<Category> {
    await this.assertNameAvailable(userId, dto.name, dto.type);

    const category = this.categories.create({
      ...dto,
      userId,
      // Só a semeadura cria categoria default. Ninguém "promove" a própria
      // categoria a não-excluível pela API.
      isDefault: false,
    });
    return this.categories.save(category);
  }

  /**
   * `includeArchived` default false: é o formulário de lançamento que chama
   * sem parâmetro, e ele nunca pode oferecer categoria arquivada. A tela de
   * categorias, que precisa vê-las, pede explicitamente.
   */
  findAll(userId: number, includeArchived = false): Promise<Category[]> {
    return this.categories.find({
      where: includeArchived ? { userId } : { userId, archivedAt: IsNull() },
      order: { name: 'ASC' },
    });
  }

  async findOne(id: number, userId: number): Promise<Category> {
    const category = await this.categories.findOne({ where: { id, userId } });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    return category;
  }

  async update(
    id: number,
    userId: number,
    dto: UpdateCategoryDto,
  ): Promise<Category> {
    const category = await this.findOne(id, userId);

    // Renomear categoria semeada é permitido — só a exclusão é bloqueada.
    if (dto.name !== undefined && dto.name !== category.name) {
      await this.assertNameAvailable(userId, dto.name, category.type, id);
    }

    Object.assign(category, dto);
    return this.categories.save(category);
  }

  async archive(id: number, userId: number): Promise<Category> {
    const category = await this.findOne(id, userId);
    if (category.archivedAt) {
      return category; // idempotente: arquivar o que já está arquivado é no-op
    }
    category.archivedAt = new Date();
    const saved = await this.categories.save(category);

    // Mesmo aviso do arquivamento de conta, e pela mesma razão: a regra
    // para no próximo top-up e a falta do lançamento não chama atenção.
    // Mesma razão do arquivamento de conta: suspende agora, não depois.
    const ativas = await this.recurrences.suspendByCategory(
      userId,
      id,
      category.name,
    );
    if (ativas === 0) return saved;

    return Object.assign(saved, {
      recurrenceSuspensionWarning:
        `${contar(ativas, 'regra de recorrência nesta categoria para', 'regras de recorrência nesta categoria param')} ` +
        'de gerar lançamento: categoria arquivada não recebe lançamento ' +
        'novo. Nada do que já foi gerado é apagado. Troque a categoria da ' +
        'regra, ou desarquive esta, e retome a regra.',
    });
  }

  /**
   * Desarquivar nunca falha por colisão de nome, e é por isso que a unique
   * ignora `archivedAt`: o nome ficou reservado o tempo todo — ver o
   * docblock da entity.
   */
  async unarchive(id: number, userId: number): Promise<Category> {
    const category = await this.findOne(id, userId);
    if (!category.archivedAt) {
      return category;
    }
    category.archivedAt = null;
    return this.categories.save(category);
  }

  /**
   * Exclusão com três recusas, todas em 409 e todas sugerindo o arquivamento
   * como saída:
   *
   * 1. **Semeada** (`isDefault`): a lista padrão é a taxonomia da conta.
   * 2. **Tem transação**, de QUALQUER status — inclusive CANCELED. É um
   *    predicado de existência, sem filtro: uma regra que olhasse status
   *    precisaria ser revisitada a cada status novo, e alguém esqueceria.
   *    Transação cancelada é registro histórico definitivo (não há
   *    "descancelar" na API), e o `ON DELETE SET NULL` do `categoryId`
   *    cortaria o vínculo dela.
   * 3. **Tem orçamento**: `budgets.categoryId` é `ON DELETE RESTRICT`, mas
   *    como aqui é softDelete a FK nunca dispararia — o budget passaria a
   *    apontar para uma categoria que o TypeORM não devolve mais em
   *    `relations: ['category']`, e a linha do orçamento ficaria sem nome
   *    na tela.
   */
  async remove(id: number, userId: number): Promise<void> {
    const category = await this.findOne(id, userId);

    if (category.isDefault) {
      throw conflict(
        `"${category.name}" é uma categoria padrão da conta e não pode ser ` +
          'excluída. Arquive-a para tirá-la da seleção de lançamentos.',
        semCampo('cadastro-padrao'),
      );
    }

    const [transactionCount, budgetCount, recurrenceCount] = await Promise.all([
      this.transactions.count({ where: { userId, categoryId: id } }),
      this.budgets.count({ where: { userId, categoryId: id } }),
      // A FK de `recurrence_rules.categoryId` é RESTRICT, e ela NÃO
      // protege nada aqui: `softDelete` é UPDATE de `deletedAt` e não
      // dispara FK nenhuma. Quem protege é esta contagem — sem ela, a
      // regra ficaria apontando para uma categoria que o TypeORM não
      // devolve mais e falharia só no próximo top-up, meses depois.
      this.recurrences.countByCategory(userId, id),
    ]);

    if (transactionCount > 0 || budgetCount > 0 || recurrenceCount > 0) {
      const partes: string[] = [];
      if (transactionCount > 0) {
        partes.push(`${transactionCount} lançamento(s)`);
      }
      if (budgetCount > 0) {
        partes.push(`${budgetCount} orçamento(s)`);
      }
      if (recurrenceCount > 0) {
        partes.push(`${recurrenceCount} regra(s) de recorrência`);
      }
      throw conflict(
        `"${category.name}" tem ${partes.join(' e ')} e não pode ser ` +
          'excluída — o histórico deixaria de ter categoria. Arquive-a: ' +
          'ela some da seleção de lançamentos novos e continua valendo no ' +
          'que já foi lançado.',
        semCampo('tem-historico'),
      );
    }

    await this.categories.softDelete({ id, userId });
  }

  /**
   * Checagem explícita em vez de deixar a unique estourar, porque a
   * MENSAGEM depende do estado da conflitante: se a que ocupa o nome está
   * arquivada, o caminho certo é desarquivar, não inventar outro nome. O
   * `UniqueViolationFilter` global segue como rede para a corrida entre
   * duas requisições simultâneas.
   */
  private async assertNameAvailable(
    userId: number,
    name: string,
    type: Category['type'],
    ignoreId?: number,
  ): Promise<void> {
    const existing = await this.categories.findOne({
      where: {
        userId,
        name,
        type,
        ...(ignoreId ? { id: Not(ignoreId) } : {}),
      },
    });
    if (!existing) return;

    if (existing.archivedAt) {
      throw conflict(
        `Já existe uma categoria arquivada chamada "${name}" para esse ` +
          'tipo. Desarquive-a em vez de criar outra.',
        'name',
      );
    }
    throw conflict(
      'Já existe uma categoria com esse nome para esse tipo',
      'name',
    );
  }
}
