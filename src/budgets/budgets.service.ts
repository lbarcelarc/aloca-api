import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Budget } from './entities/budget.entity';
import {
  Category,
  TransactionType,
} from '../transactions/entities/category.entity';
import {
  Transaction,
  TransactionKind,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';
import { UpsertBudgetDto } from './dto/upsert-budget.dto';
import { normalizeToFirstOfMonth } from '../transactions/utils/date.util';
import { SpentRow, toSpentMap } from './utils/spent.util';
import { GASTO_POR_CATEGORIA_NAO_RESPONDE } from '../common/text/gasto-por-categoria';

export interface BudgetWithSpent extends Budget {
  spent: Decimal;
  /**
   * O que `spent` NÃO responde, viajando com o dado — mesma regra do
   * `answers` do snapshot e do `doesNotAnswer` do `byCategory`.
   *
   * Existe porque os dois números agora são A MESMA CONTA e precisam
   * declarar A MESMA lacuna: antes, o `byCategory` dizia que o estorno
   * inflava a fatia e o `spent` ficava calado sobre o mesmo defeito, e
   * quem confiasse no campo que declara concluiria que o outro estava
   * certo.
   */
  doesNotAnswer: string;
  /**
   * Preenchido só no orçamento herdado sobre categoria de RECEITA — ver
   * `assertCategoriaDeDespesa`. Ausente é o caso normal.
   */
  unsupportedCategory?: string;
}

/**
 * ⚠️ ORÇAMENTO É DE DESPESA, E `spent` SÓ SOMA DESPESA.
 *
 * A frase é a mesma do `byCategory` de propósito: os dois respondem à
 * mesma pergunta sobre a mesma categoria, e frases diferentes fariam a
 * tela parecer ter duas contas.
 *
 * ⚠️ **A ressalva do MÊS FUTURO não entra aqui, e a divisão é a que importa.**
 * Ela chegou a entrar, e foi vista MEDINDO A TELA em 10/09/2026: no mês
 * corrente ela afirmava algo que não valia para aquele mês, e no mês futuro
 * ela repetia, em nota de rodapé, o aviso que a tela já dá em destaque ao
 * lado do seletor. Empilhar duas explicações dizendo a mesma coisa é o
 * defeito, não a economia.
 *
 * O corte: este campo diz o que a SOMA deixa de fora — vale em qualquer mês.
 * Que o mês pedido ainda não chegou é sobre o RECORTE, não sobre a soma, e
 * quem sabe qual mês está na tela é a tela.
 */
const NAO_RESPONDE = GASTO_POR_CATEGORIA_NAO_RESPONDE;

@Injectable()
export class BudgetsService {
  constructor(
    @InjectRepository(Budget)
    private readonly budgets: Repository<Budget>,
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
  ) {}

  async upsert(userId: number, dto: UpsertBudgetDto): Promise<Budget> {
    const category = await this.categories.findOne({
      where: { id: dto.categoryId, userId },
    });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    this.assertCategoriaDeDespesa(category);

    const referenceMonth = normalizeToFirstOfMonth(dto.referenceMonth);
    const limitAmount = new Decimal(dto.limitAmount);

    const existing = await this.budgets.findOne({
      where: { userId, categoryId: dto.categoryId, referenceMonth },
    });

    if (existing) {
      existing.limitAmount = limitAmount;
      return this.budgets.save(existing);
    }

    const budget = this.budgets.create({
      userId,
      categoryId: dto.categoryId,
      referenceMonth,
      limitAmount,
    });
    return this.budgets.save(budget);
  }

  async findForMonth(
    userId: number,
    month: string,
  ): Promise<BudgetWithSpent[]> {
    const referenceMonth = normalizeToFirstOfMonth(month);

    const budgets = await this.budgets.find({
      where: { userId, referenceMonth },
      relations: ['category'],
    });

    const spentRows = await this.transactions
      .createQueryBuilder('t')
      .select('t.categoryId', 'categoryId')
      .addSelect('SUM(t.amount)', 'spent')
      .where('t.userId = :userId', { userId })
      // ⚠️ SELEÇÃO POR TIPO, não exclusão de tipos: é a mesma forma do
      // `income`/`expense` do resumo e do `byCategory`, e é o que mantém
      // transferência fora POR CONSTRUÇÃO — quem não é EXPENSE nunca
      // entra, e não há filtro de exclusão para alguém esquecer ao mexer
      // nesta query.
      //
      // Antes daqui a soma era de TUDO que não fosse CANCELED, e o
      // `byCategory` já selecionava EXPENSE: dois números respondendo a
      // mesma pergunta sobre a mesma categoria, capazes de discordar.
      .andWhere('t.type = :expenseType', {
        expenseType: TransactionKind.EXPENSE,
      })
      .andWhere('t.competenceDate = :referenceMonth', { referenceMonth })
      .andWhere('t.status != :canceled', {
        canceled: TransactionStatus.CANCELED,
      })
      .groupBy('t.categoryId')
      .getRawMany<SpentRow>();

    const spentMap = toSpentMap(spentRows);

    return budgets.map((budget) => {
      const linha: BudgetWithSpent = {
        ...budget,
        spent: spentMap.get(budget.categoryId) ?? new Decimal(0),
        doesNotAnswer: NAO_RESPONDE,
      };

      // ⚠️ ZERO SILENCIOSO É O QUE ESTA FRASE EVITA. Um orçamento herdado
      // sobre categoria de RECEITA passa a somar zero para sempre — o
      // número está certo (não há despesa naquela categoria) e a linha,
      // sozinha, pareceria um orçamento folgado. A criação nova já é
      // recusada; esta é a saída para o que já estiver gravado.
      if (budget.category && budget.category.type !== TransactionType.EXPENSE) {
        linha.unsupportedCategory =
          `"${budget.category.name}" é uma categoria de receita, e ` +
          'orçamento é de gasto: o valor gasto aqui será sempre R$ 0,00 ' +
          'porque receita não é despesa. Este orçamento não tem o que ' +
          'controlar — exclua-o.';
      }

      return linha;
    });
  }

  /**
   * ⚠️ ORÇAMENTO SÓ EM CATEGORIA DE DESPESA.
   *
   * Era aceito e não fazia sentido nenhum: `spent` somava as RECEITAS
   * daquela categoria e chamava aquilo de gasto, então um orçamento de
   * R$ 1.000 sobre "Salário" aparecia estourado em 700% no mês em que o
   * salário caiu. Medido em 10/09/2026 contra Postgres real: `spent`
   * devolvia 7.000,00 e o `byCategory` não trazia fatia nenhuma para a
   * mesma categoria — a divergência inteira entre os dois números morava
   * aqui.
   *
   * E é SÓ aqui: o tipo da transação tem que casar com o da categoria
   * (400 em `POST /transactions`) e o tipo da categoria NÃO é editável —
   * as duas coisas foram medidas. Então uma categoria de DESPESA nunca
   * carregou linha de receita, e o `spent` dela já era igual ao
   * `byCategory` antes desta correção.
   */
  private assertCategoriaDeDespesa(category: Category): void {
    if (category.type === TransactionType.EXPENSE) return;
    throw new BadRequestException(
      `"${category.name}" é uma categoria de receita, e orçamento é de ` +
        'gasto: o valor gasto seria sempre R$ 0,00, porque receita não é ' +
        'despesa. Para acompanhar quanto entrou, o lugar é o resumo do ' +
        'mês, não o orçamento.',
    );
  }

  async remove(id: number, userId: number): Promise<void> {
    const budget = await this.budgets.findOne({ where: { id, userId } });
    if (!budget) throw new NotFoundException('Orçamento não encontrado');
    await this.budgets.delete({ id, userId });
  }
}
