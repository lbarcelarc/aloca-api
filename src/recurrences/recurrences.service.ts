import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import Decimal from 'decimal.js';
import {
  RecurrenceKind,
  RecurrenceRule,
} from './entities/recurrence-rule.entity';
import {
  Transaction,
  TransactionKind,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';
import { Category } from '../transactions/entities/category.entity';
import { Account, isCreditCard } from '../accounts/entities/account.entity';
import { CardCycle } from '../accounts/utils/invoice.util';
import { CreateRecurrenceDto } from './dto/create-recurrence.dto';
import { UpdateRecurrenceDto } from './dto/update-recurrence.dto';
import {
  OcorrenciaPlanejada,
  horizonteDe,
  limiteDoHorizonte,
  ocorrenciasAte,
} from './utils/recurrence.util';
import { normalizeToFirstOfMonth } from '../transactions/utils/date.util';
import { conflict, semCampo } from '../common/http/conflict';
import { contar, dinheiroBr, mesBr } from '../common/text/pt-br';

/** O que uma edição alcança nas ocorrências já geradas. */
export interface AlcanceDaEdicao {
  /** Quantas ocorrências futuras pendentes foram reescritas. */
  updatedOccurrences: number;
  /** A partir de qual competência a edição valeu. */
  fromCompetence: string;
  /**
   * Ocorrências que ficaram ALÉM do fim novo e por isso saíram. Encurtar
   * a regra sem podá-las deixaria a série passando do fim que o dono
   * acabou de definir.
   */
  removedBeyondEnd: number;
}

export interface RecurrenceHorizon {
  months: number;
  materializedThrough: string | null;
  criterion: string;
  provisional: true;
}

export type RecurrenceRuleView = RecurrenceRule & {
  horizon: RecurrenceHorizon;
  answers: string;
  doesNotAnswer: string;
};

export interface RecurrenceDeletionReceipt {
  deletedAt: Date;
  rule: { id: number; description: string };
  removedOccurrences: number;
  keptOccurrences: number;
  answers: string;
  doesNotAnswer: string;
}

/**
 * A REGRA que fabrica lançamento recorrente, e o top-up que a mantém em
 * dia.
 *
 * ---
 * ⚠️ AS DUAS METADES DE "TODAS AS FUTURAS"
 *
 * É o ponto em que este bloco erra, se errar. Uma série materializada tem
 * DUAS metades: as linhas que já existem e a REGRA, que fabrica as que
 * ainda não existem.
 *
 *   - mexer só nas linhas: o valor novo vale até o horizonte e o ANTIGO
 *     VOLTA sozinho no mês seguinte a ele. O defeito aparece meses
 *     depois, com a causa fora de vista;
 *   - mexer só na regra: a tela continua mostrando o valor antigo pelos
 *     próximos doze meses, e quem editou conclui que a edição não pegou.
 *
 * As duas na MESMA transação de banco, sempre — `aplicarNaRegraENasFuturas`
 * é o único caminho, e tanto `PATCH /recurrences/:id` quanto
 * `PATCH /transactions/:id/series` passam por ele. Há teste que avança o
 * relógio ALÉM do horizonte e exige que o mês 13 nasça com o valor novo:
 * ver as doze linhas mudarem não prova nada sobre a metade que importa.
 *
 * ---
 * O TOP-UP GRAVA NUMA LEITURA, E ISSO É DELIBERADO
 *
 * Não há CRON neste projeto (depende de gatilho externo, e o serviço
 * hiberna). O preenchimento é preguiçoso, no desenho de `index_rates`.
 *
 * Gravar em rota de leitura já custou dois 409 aqui — o relatório anual
 * frio e a cobertura do CDI —, e os dois eram a mesma forma:
 * ler-depois-gravar sem atomicidade. A defesa é a que consertou os dois,
 * aplicada no primeiro dia: o insert é `ON CONFLICT DO NOTHING` sobre a
 * unique `uq_transactions_recurrence_competence`, então a decisão de
 * inserir ou não é do BANCO, dentro da mesma instrução. Medido: a segunda
 * geração idêntica de doze meses insere zero linhas.
 */
@Injectable()
export class RecurrencesService {
  constructor(
    @InjectRepository(RecurrenceRule)
    private readonly rules: Repository<RecurrenceRule>,
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Hoje em `YYYY-MM-DD`.
   *
   * UTC, e o desvio é conhecido e inofensivo POR DIREÇÃO: depois das 21h
   * em UTC-3 a data já virou, então na última noite do mês o horizonte
   * pode adiantar um mês. O efeito é uma competência a mais materializada
   * — nunca uma a menos, que seria um mês sem nascer.
   */
  private hoje(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private mesCorrente(): string {
    return normalizeToFirstOfMonth(this.hoje());
  }

  // ------------------------------------------------------------------
  // Criação
  // ------------------------------------------------------------------

  async create(
    userId: number,
    dto: CreateRecurrenceDto,
  ): Promise<RecurrenceRuleView> {
    if (dto.endDate && dto.maxOccurrences) {
      throw new BadRequestException(
        'Informe o fim por data OU por contagem, não os dois: "até ' +
          'dezembro" e "12 vezes" são intenções diferentes, e guardar as ' +
          'duas deixaria a regra com dois fins capazes de discordar.',
      );
    }

    const category = await this.findCategory(dto.categoryId, userId);
    if ((category.type as string) !== (dto.type as string)) {
      throw new BadRequestException(
        'O tipo da regra não corresponde ao tipo da categoria',
      );
    }
    this.assertCategoryNotArchived(category);

    const account = await this.findAccount(dto.accountId, userId);
    this.assertAccountNotArchived(account);

    const cartao = isCreditCard(account);
    if (cartao && dto.firstDueDate) {
      throw new BadRequestException(
        `"${account.name}" é um cartão de crédito: o vencimento de cada ` +
          'ocorrência sai do fechamento da fatura, não do que for ' +
          'informado aqui. Aceitar a data enviada faria a ocorrência ' +
          'vencer num dia que a fatura não escolheu.',
      );
    }
    // ⚠️ DIA 29, 30 OU 31 EM CARTÃO É RECUSADO, e o caso veio da MEDIÇÃO:
    // o teste de propriedade do plano varreu seis configurações de cartão
    // dia a dia e achou a colisão em `closingDay: 28` com início no dia
    // 29 — janeiro (29/01, depois do fechamento) e fevereiro (28/02, dia
    // clampado) caem na MESMA fatura.
    //
    // Duas compras numa fatura só é o comportamento certo de um cartão de
    // verdade; o que não cabe é no MODELO, onde a ocorrência é uma por
    // (regra, competência) — é a unique que torna o top-up idempotente, e
    // afrouxá-la para caber este caso devolveria a duplicação a cada
    // leitura de tela.
    //
    // A recusa é aqui, na criação, e não na geração: falhar no top-up
    // quebraria uma LEITURA meses depois, com a causa fora de vista.
    if (cartao && Number(dto.startDate.slice(8, 10)) > 28) {
      throw new BadRequestException(
        'Em cartão, a recorrência precisa começar num dia até 28: fevereiro ' +
          'não tem os dias 29 a 31, e a cobrança desse mês acabaria caindo ' +
          'na mesma fatura que a do mês anterior — duas ocorrências numa ' +
          'fatura só, que a série não sabe representar. Escolha um dia até ' +
          'o 28.',
      );
    }

    if (!cartao && !dto.firstDueDate) {
      throw new BadRequestException(
        'Informe o vencimento da primeira ocorrência: em conta de caixa ' +
          'ele não é derivado de nada, e as ocorrências seguintes vencem ' +
          'no mesmo dia dos meses seguintes.',
      );
    }

    // ⚠️ O INÍCIO NÃO PODE ESTAR NUM MÊS JÁ PASSADO, e a recusa evita
    // fabricar dívida: uma regra que começasse há dois anos nasceria com
    // vinte e quatro ocorrências PENDENTES que ninguém deixou de pagar —
    // elas simplesmente nunca existiram. Lançamento do passado se
    // registra à mão, um a um, porque cada um é um fato que aconteceu.
    if (normalizeToFirstOfMonth(dto.startDate) < this.mesCorrente()) {
      throw new BadRequestException(
        `A regra não pode começar em ${mesBr(dto.startDate)}, que já ` +
          'passou: ela nasceria com meses de ocorrências pendentes que ' +
          'ninguém deixou de pagar. Comece no mês corrente ou num futuro, ' +
          'e registre à mão o que já aconteceu.',
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const rule = manager.create(RecurrenceRule, {
        userId,
        type: dto.type,
        amount: new Decimal(dto.amount),
        description: dto.description,
        categoryId: category.id,
        accountId: account.id,
        intervalMonths: dto.intervalMonths,
        startDate: dto.startDate,
        firstDueDate: dto.firstDueDate ?? null,
        endDate: dto.endDate ?? null,
        maxOccurrences: dto.maxOccurrences ?? null,
        materializedThrough: null,
        suspendedAt: null,
        suspendedReason: null,
        notes: dto.notes ?? null,
      });

      const saved = await manager.save(RecurrenceRule, rule);
      await this.materializar(manager, saved, account, category);
      return this.view(saved, account);
    });
  }

  // ------------------------------------------------------------------
  // Leitura
  // ------------------------------------------------------------------

  async findAll(
    userId: number,
    includeEnded = false,
  ): Promise<RecurrenceRuleView[]> {
    await this.topUp(userId);

    const rules = await this.rules.find({
      where: { userId },
      order: { description: 'ASC' },
    });

    if (rules.length === 0) return [];
    const contas = await this.accounts.find({
      where: { userId, id: In(rules.map((r) => r.accountId)) },
    });
    const porId = new Map(contas.map((c) => [c.id, c]));

    return rules
      .filter((rule) => includeEnded || !this.encerrada(rule))
      .map((rule) => this.view(rule, porId.get(rule.accountId)!));
  }

  async findOne(id: number, userId: number): Promise<RecurrenceRuleView> {
    const rule = await this.buscarRegra(id, userId);
    const account = await this.findAccount(rule.accountId, userId);
    return this.view(rule, account);
  }

  private async buscarRegra(
    id: number,
    userId: number,
  ): Promise<RecurrenceRule> {
    const rule = await this.rules.findOne({ where: { id, userId } });
    if (!rule)
      throw new NotFoundException('Regra de recorrência não encontrada');
    return rule;
  }

  // ------------------------------------------------------------------
  // Materialização e top-up
  // ------------------------------------------------------------------

  /**
   * Gera as ocorrências que faltam, até o horizonte (ou até
   * `ateCompetencia`, quando alguém pediu um mês mais distante).
   *
   * ⚠️ Insere o PLANO INTEIRO, não só o pedaço que falta, e é isso que a
   * torna idempotente sem depender de `materializedThrough` estar certo:
   * o que já existe bate na unique e é ignorado pelo banco. Um mês
   * excluído à mão continua excluído, porque a linha soft-deletada segue
   * ocupando a chave — a unique é sem filtro de `deletedAt` justamente
   * para isso.
   */
  private async materializar(
    manager: EntityManager,
    rule: RecurrenceRule,
    account: Account,
    category: Category,
    ateCompetencia?: string,
  ): Promise<number> {
    if (rule.suspendedAt) return 0;

    const motivo = this.motivoDeSuspensao(account, category);
    if (motivo) {
      await this.suspender(manager, rule, motivo);
      return 0;
    }

    const cycle = this.cycleDe(account);
    const limitePadrao = limiteDoHorizonte(this.hoje(), cycle);
    const limite =
      ateCompetencia && ateCompetencia > limitePadrao
        ? normalizeToFirstOfMonth(ateCompetencia)
        : limitePadrao;

    const planejadas = ocorrenciasAte(
      {
        startDate: rule.startDate,
        firstDueDate: rule.firstDueDate,
        intervalMonths: rule.intervalMonths,
        endDate: rule.endDate,
        maxOccurrences: rule.maxOccurrences,
        cycle,
      },
      limite,
    );

    if (planejadas.length === 0) return 0;

    const criadas = await this.inserirIgnorandoExistentes(
      manager,
      rule,
      category,
      planejadas,
    );

    const ultima = planejadas[planejadas.length - 1].competenceDate;
    if (!rule.materializedThrough || rule.materializedThrough < ultima) {
      rule.materializedThrough = ultima;
      await manager.update(
        RecurrenceRule,
        { id: rule.id },
        { materializedThrough: ultima },
      );
    }

    return criadas;
  }

  /**
   * O insert com `ON CONFLICT DO NOTHING`, que é a defesa contra a
   * corrida do top-up em rota de leitura.
   *
   * `orIgnore()` é o que o TypeORM traduz para `ON CONFLICT DO NOTHING`.
   * `save()` no lugar dele faria ler-depois-gravar por linha — a forma
   * exata que devolvia 409 no relatório anual frio.
   */
  private async inserirIgnorandoExistentes(
    manager: EntityManager,
    rule: RecurrenceRule,
    category: Category,
    planejadas: OcorrenciaPlanejada[],
  ): Promise<number> {
    const linhas = planejadas.map((o) => ({
      userId: rule.userId,
      // As ocorrências NASCEM PENDENTES, inclusive em cartão — e aqui a
      // regra diverge de `POST /transactions/card-purchase`, que nasce
      // PAGA de propósito. Lá se registra uma compra que JÁ aconteceu;
      // aqui se antecipa uma que ainda não. Nascer paga poria no limite
      // do cartão uma assinatura que a operadora ainda não cobrou.
      type: rule.type as unknown as TransactionKind,
      status: TransactionStatus.PENDING,
      paidAt: null,
      amount: rule.amount,
      description: rule.description,
      categoryId: category.id,
      categoryNameSnapshot: category.name,
      accountId: rule.accountId,
      destinationAccountId: null,
      competenceDate: o.competenceDate,
      dueDate: o.dueDate,
      recurrenceId: rule.id,
      notes: rule.notes,
    }));

    const result = await manager
      .createQueryBuilder()
      .insert()
      .into(Transaction)
      .values(linhas)
      .orIgnore()
      .execute();

    return Array.isArray(result.raw) ? result.raw.length : 0;
  }

  /**
   * Top-up de todas as regras ativas do usuário.
   *
   * `month` estende o limite quando alguém pede um mês além do horizonte
   * — é o gatilho que faz `GET /transactions?month=` de um mês distante
   * não vir vazio.
   */
  async topUp(userId: number, month?: string): Promise<number> {
    const alvo = month ? normalizeToFirstOfMonth(month) : undefined;

    const candidatas = await this.rules.find({
      where: { userId, suspendedAt: IsNull() },
    });
    if (candidatas.length === 0) return 0;

    // As contas de uma vez só. Uma consulta por regra faria o `GET
    // /transactions` de um mês distante custar N idas ao Neon — a mesma
    // razão pela qual `getDatedFlowsByMonth` consulta a série inteira de
    // uma vez.
    const contas = await this.accounts.find({
      where: { userId, id: In(candidatas.map((r) => r.accountId)) },
    });
    const porId = new Map(contas.map((c) => [c.id, c]));
    const hoje = this.hoje();

    let criadas = 0;
    for (const rule of candidatas) {
      if (this.encerrada(rule)) continue;
      const account = porId.get(rule.accountId);
      if (!account) continue;

      const padrao = limiteDoHorizonte(hoje, this.cycleDe(account));
      const limite = alvo && alvo > padrao ? alvo : padrao;
      // Já materializada até o limite: não há o que gerar, e um insert que
      // só produziria conflito é escrita no banco a cada leitura de tela.
      if (rule.materializedThrough && rule.materializedThrough >= limite) {
        continue;
      }

      criadas += await this.dataSource.transaction(async (manager) => {
        const category = await this.findCategory(rule.categoryId, userId);
        return this.materializar(manager, rule, account, category, limite);
      });
    }
    return criadas;
  }

  // ------------------------------------------------------------------
  // Suspensão
  // ------------------------------------------------------------------

  /**
   * ⚠️ A REGRA SE SUSPENDE, NUNCA GERA À REVELIA E NUNCA FALHA CALADA.
   *
   * Conta e categoria arquivadas não recebem lançamento novo — e isso é
   * regra de SERVIDOR, não de tela: existe justamente para o caminho que
   * não passa por formulário. O gerador roda sem ninguém olhando, então
   * ele é o caminho.
   *
   * As três saídas possíveis, e por que duas não servem:
   *
   *   - gerar assim mesmo fura a guarda por uma porta que nenhuma tela
   *     abre, e o lançamento cai numa conta que o dono tirou de uso;
   *   - estourar derrubaria a lista de lançamentos inteira por causa de
   *     uma regra — o defeito da corretora apagada derrubando
   *     `listPositions`, de novo;
   *   - suspender para, DIZ que parou e diz o motivo.
   *
   * Voltar é ato explícito (`resume`). Se voltasse sozinha ao desarquivar
   * a conta, meses de ocorrências apareceriam de uma vez sem ninguém ter
   * pedido — e o dono descobriria pelo total do mês.
   */
  private motivoDeSuspensao(
    account: Account,
    category: Category,
  ): string | null {
    if (account.archivedAt) return motivoDaConta(account.name);
    if (category.archivedAt) return motivoDaCategoria(category.name);
    return null;
  }

  /**
   * ⚠️ SUSPENDE NA HORA DO ARQUIVAMENTO, e não no próximo top-up.
   *
   * O defeito que isto fecha foi visto MEDINDO A TELA em 10/09/2026: ao
   * arquivar a conta, a resposta já dizia "1 regra desta conta PARA de gerar
   * lançamento" — no presente — e a regra continuava marcada como ativa, com
   * a tela mostrando o horizonte normalmente. Ela só se suspendia quando o
   * horizonte precisasse avançar, o que pode levar até um mês.
   *
   * Não era mentira sobre o passado (nada deixou de ser gerado ainda: o que
   * havia para gerar já estava lá), mas era mentira sobre o ESTADO — o
   * desfecho já estava decidido, e a tela mostrava uma regra saudável que
   * ia parar. "Some sem avisar, um mês depois" é exatamente o pior caso que
   * a suspensão existe para não ter.
   *
   * Devolve quantas foram suspensas, para quem arquivou poder dizer.
   */
  async suspendByAccount(
    userId: number,
    accountId: number,
    accountName: string,
  ): Promise<number> {
    return this.suspenderAtivas(
      { userId, accountId },
      motivoDaConta(accountName),
    );
  }

  async suspendByCategory(
    userId: number,
    categoryId: number,
    categoryName: string,
  ): Promise<number> {
    return this.suspenderAtivas(
      { userId, categoryId },
      motivoDaCategoria(categoryName),
    );
  }

  private async suspenderAtivas(
    where: { userId: number; accountId?: number; categoryId?: number },
    motivo: string,
  ): Promise<number> {
    const resultado = await this.rules.update(
      { ...where, suspendedAt: IsNull() },
      { suspendedAt: new Date(), suspendedReason: motivo },
    );
    return resultado.affected ?? 0;
  }

  private async suspender(
    manager: EntityManager,
    rule: RecurrenceRule,
    motivo: string,
  ): Promise<void> {
    rule.suspendedAt = new Date();
    rule.suspendedReason = motivo;
    await manager.update(
      RecurrenceRule,
      { id: rule.id },
      { suspendedAt: rule.suspendedAt, suspendedReason: motivo },
    );
  }

  async resume(id: number, userId: number): Promise<RecurrenceRuleView> {
    const rule = await this.buscarRegra(id, userId);
    if (!rule.suspendedAt) {
      const account = await this.findAccount(rule.accountId, userId);
      return this.view(rule, account); // idempotente, como /archive
    }

    const account = await this.findAccount(rule.accountId, userId);
    const category = await this.findCategory(rule.categoryId, userId);
    const motivo = this.motivoDeSuspensao(account, category);
    if (motivo) {
      throw conflict(
        `A regra continua sem poder gerar: ${motivo}`,
        semCampo('tem-historico'),
      );
    }

    return this.dataSource.transaction(async (manager) => {
      rule.suspendedAt = null;
      rule.suspendedReason = null;
      await manager.update(
        RecurrenceRule,
        { id: rule.id },
        { suspendedAt: null, suspendedReason: null },
      );
      await this.materializar(manager, rule, account, category);
      return this.view(rule, account);
    });
  }

  // ------------------------------------------------------------------
  // Edição — as duas metades
  // ------------------------------------------------------------------

  async update(
    id: number,
    userId: number,
    dto: UpdateRecurrenceDto,
  ): Promise<RecurrenceRuleView & { seriesChange: AlcanceDaEdicao }> {
    const rule = await this.buscarRegra(id, userId);
    return this.aplicarNaRegraENasFuturas(
      rule,
      userId,
      dto,
      this.mesCorrente(),
    );
  }

  /**
   * O caminho de `PATCH /transactions/:id/series` quando a âncora é uma
   * ocorrência: a edição vale desta competência em diante.
   */
  async updateFromOccurrence(
    recurrenceId: number,
    userId: number,
    fromCompetence: string,
    dto: UpdateRecurrenceDto,
  ): Promise<AlcanceDaEdicao> {
    const rule = await this.buscarRegra(recurrenceId, userId);
    const resultado = await this.aplicarNaRegraENasFuturas(
      rule,
      userId,
      dto,
      normalizeToFirstOfMonth(fromCompetence),
    );
    return resultado.seriesChange;
  }

  /**
   * ⚠️ AS DUAS METADES, NA MESMA TRANSAÇÃO DE BANCO. Ver o docblock da
   * classe: separá-las é o defeito que aparece meses depois.
   */
  private async aplicarNaRegraENasFuturas(
    rule: RecurrenceRule,
    userId: number,
    dto: UpdateRecurrenceDto,
    fromCompetence: string,
  ): Promise<RecurrenceRuleView & { seriesChange: AlcanceDaEdicao }> {
    let category: Category | null = null;
    if (dto.categoryId !== undefined && dto.categoryId !== rule.categoryId) {
      category = await this.findCategory(dto.categoryId, userId);
      if ((category.type as string) !== (rule.type as string)) {
        throw new BadRequestException(
          'O tipo da categoria não corresponde ao tipo da regra',
        );
      }
      this.assertCategoryNotArchived(category);
    }

    if (dto.endDate !== undefined && dto.maxOccurrences !== undefined) {
      const ambos = dto.endDate !== null && dto.maxOccurrences !== null;
      if (ambos) {
        throw new BadRequestException(
          'Informe o fim por data OU por contagem, não os dois.',
        );
      }
    }

    const account = await this.findAccount(rule.accountId, userId);

    return this.dataSource.transaction(async (manager) => {
      if (dto.amount !== undefined) rule.amount = new Decimal(dto.amount);
      if (dto.description !== undefined) rule.description = dto.description;
      if (category) rule.categoryId = category.id;
      if (dto.notes !== undefined) rule.notes = dto.notes;
      if (dto.endDate !== undefined) {
        rule.endDate = dto.endDate;
        if (dto.endDate !== null) rule.maxOccurrences = null;
      }
      if (dto.maxOccurrences !== undefined) {
        rule.maxOccurrences = dto.maxOccurrences;
        if (dto.maxOccurrences !== null) rule.endDate = null;
      }

      // METADE 1: a regra, que fabrica o que ainda não existe.
      await manager.save(RecurrenceRule, rule);

      // METADE 2: as ocorrências futuras que já existem.
      const categoriaAtual =
        category ?? (await this.findCategory(rule.categoryId, userId));
      const futuras = await manager.find(Transaction, {
        where: {
          userId,
          recurrenceId: rule.id,
          status: TransactionStatus.PENDING,
          competenceDate: MoreThanOrEqual(fromCompetence),
        },
      });

      for (const tx of futuras) {
        tx.amount = rule.amount;
        tx.description = rule.description;
        tx.categoryId = categoriaAtual.id;
        tx.categoryNameSnapshot = categoriaAtual.name;
        tx.notes = rule.notes;
      }
      if (futuras.length > 0) await manager.save(Transaction, futuras);

      // Um fim ENCURTADO deixa ocorrências além dele já materializadas:
      // elas param de fazer parte da regra e precisam sair, ou a série
      // passaria do fim que o dono acabou de definir.
      const removidasAlemDoFim = await this.podarAlemDoFim(
        manager,
        rule,
        account,
      );

      // O fim ALARGADO (ou limpo) precisa do caminho inverso: gerar o que
      // passou a caber. Sem isso, "agora é sem fim" não produziria mês
      // nenhum até alguém abrir a tela de novo.
      await this.materializar(manager, rule, account, categoriaAtual);

      return Object.assign(this.view(rule, account), {
        seriesChange: {
          updatedOccurrences: futuras.length,
          fromCompetence,
          removedBeyondEnd: removidasAlemDoFim,
        },
      });
    });
  }

  private async podarAlemDoFim(
    manager: EntityManager,
    rule: RecurrenceRule,
    account: Account,
  ): Promise<number> {
    const cycle = this.cycleDe(account);
    const planejadas = ocorrenciasAte(
      {
        startDate: rule.startDate,
        firstDueDate: rule.firstDueDate,
        intervalMonths: rule.intervalMonths,
        endDate: rule.endDate,
        maxOccurrences: rule.maxOccurrences,
        cycle,
      },
      limiteDoHorizonte(this.hoje(), cycle),
    );
    const validas = new Set(planejadas.map((o) => o.competenceDate));

    const existentes = await manager.find(Transaction, {
      where: {
        userId: rule.userId,
        recurrenceId: rule.id,
        status: TransactionStatus.PENDING,
        competenceDate: MoreThanOrEqual(this.mesCorrente()),
      },
    });
    const sobrando = existentes.filter(
      (t) => !validas.has(normalizeToFirstOfMonth(t.competenceDate)),
    );
    if (sobrando.length === 0) return 0;

    await manager.softRemove(Transaction, sobrando);
    return sobrando.length;
  }

  // ------------------------------------------------------------------
  // Exclusão
  // ------------------------------------------------------------------

  /**
   * As FUTURAS pendentes somem; as passadas e as pagas ficam, COM o
   * vínculo — nunca órfãs.
   *
   * Nulá-lo perderia "esta despesa era o aluguel" e tornaria uma regra
   * recriada depois indistinguível da antiga. O preço é que toda leitura
   * que junta a regra precisa de `withDeleted: true`, e há teste.
   *
   * "Futura" é competência DO MÊS CORRENTE em diante: uma pendente de um
   * mês passado é conta que ficou sem pagar, e apagá-la sumiria com uma
   * dívida real da tela.
   */
  async remove(id: number, userId: number): Promise<RecurrenceDeletionReceipt> {
    const rule = await this.buscarRegra(id, userId);
    const mes = this.mesCorrente();

    return this.dataSource.transaction(async (manager) => {
      const futuras = await manager.find(Transaction, {
        where: {
          userId,
          recurrenceId: rule.id,
          status: TransactionStatus.PENDING,
          competenceDate: MoreThanOrEqual(mes),
        },
      });
      if (futuras.length > 0) await manager.softRemove(Transaction, futuras);

      const mantidas = await manager.count(Transaction, {
        where: { userId, recurrenceId: rule.id },
      });

      await manager.softRemove(RecurrenceRule, rule);

      return {
        deletedAt: new Date(),
        rule: { id: rule.id, description: rule.description },
        removedOccurrences: futuras.length,
        keptOccurrences: mantidas,
        answers:
          'Nada mais nasce desta regra, e nada dela segue agendado a ' +
          'partir deste mês.',
        doesNotAnswer:
          `${contar(mantidas, 'lançamento continua', 'lançamentos continuam')} ` +
          'no histórico, com o vínculo com esta regra preservado — ' +
          'excluir a regra não apaga o que já aconteceu. Pendência de mês ' +
          'passado também fica: conta que ficou sem pagar é dívida real, e ' +
          'sumir com ela da tela não a pagaria.',
      };
    });
  }

  // ------------------------------------------------------------------
  // Vínculos (as guardas de exclusão de cadastro)
  // ------------------------------------------------------------------

  countByCategory(userId: number, categoryId: number): Promise<number> {
    return this.rules.count({ where: { userId, categoryId } });
  }

  countByAccount(userId: number, accountId: number): Promise<number> {
    return this.rules.count({ where: { userId, accountId } });
  }

  /**
   * As regras que AINDA GERAM. Uma já suspensa não entra: dizer a quem
   * arquiva que N regras vão parar, contando as que já pararam, seria
   * anunciar uma consequência que já aconteceu.
   */
  countActiveByAccount(userId: number, accountId: number): Promise<number> {
    return this.rules.count({
      where: { userId, accountId, suspendedAt: IsNull() },
    });
  }

  countActiveByCategory(userId: number, categoryId: number): Promise<number> {
    return this.rules.count({
      where: { userId, categoryId, suspendedAt: IsNull() },
    });
  }

  /**
   * Quantas ocorrências FUTURAS já geradas existem numa conta.
   *
   * É o que o `closingRuleChangeWarning` do cartão passa a contar: mudar
   * o fechamento não reatribui nada, e as ocorrências que a regra já
   * materializou estão congeladas em faturas escolhidas pela regra
   * ANTIGA. Com horizonte curto no cartão são poucas — e o número é
   * justamente o tamanho do estrago.
   */
  countFutureOccurrences(userId: number, accountId: number): Promise<number> {
    return this.transactions
      .createQueryBuilder('t')
      .where('t."userId" = :userId', { userId })
      .andWhere('t."accountId" = :accountId', { accountId })
      .andWhere('t."recurrenceId" IS NOT NULL')
      .andWhere('t."competenceDate" >= :mes', { mes: this.mesCorrente() })
      .getCount();
  }

  // ------------------------------------------------------------------
  // Apoio
  // ------------------------------------------------------------------

  private cycleDe(account: Account): CardCycle | null {
    return isCreditCard(account)
      ? { closingDay: account.closingDay!, dueDay: account.dueDay! }
      : null;
  }

  private encerrada(rule: RecurrenceRule): boolean {
    if (rule.endDate === null) return false;
    return rule.endDate < this.hoje();
  }

  private async findCategory(id: number, userId: number): Promise<Category> {
    const category = await this.categories.findOne({ where: { id, userId } });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    return category;
  }

  private async findAccount(id: number, userId: number): Promise<Account> {
    const account = await this.accounts.findOne({ where: { id, userId } });
    if (!account) throw new NotFoundException('Conta não encontrada');
    return account;
  }

  private assertCategoryNotArchived(category: Category): void {
    if (category.archivedAt) {
      throw conflict(
        `A categoria "${category.name}" está arquivada e não aceita ` +
          'lançamentos novos. Desarquive-a ou escolha outra.',
        'categoryId',
      );
    }
  }

  private assertAccountNotArchived(account: Account): void {
    if (account.archivedAt) {
      throw conflict(
        `A conta "${account.name}" está arquivada e não aceita lançamentos ` +
          'novos. Desarquive-a ou escolha outra.',
        'accountId',
      );
    }
  }

  /**
   * O RÓTULO VIAJA COM O DADO, na regra do `answers` do snapshot: a tela
   * não tem como saber sozinha até onde a série foi materializada nem por
   * que ela para ali.
   *
   * ⚠️ E é aqui que as DUAS MUDANÇAS DE CONTRATO deste bloco ficam ditas
   * para quem consome: o resumo sem `month` passa a somar futuro, e
   * orçamento de mês futuro passa a ter `spent`. Nenhuma das duas é
   * defeito; as duas assustam.
   */
  private view(rule: RecurrenceRule, account: Account): RecurrenceRuleView {
    const cartao = isCreditCard(account);
    const meses = horizonteDe(this.cycleDe(account));

    const ate = rule.materializedThrough
      ? `até ${mesBr(rule.materializedThrough)}`
      : 'ainda não gerou nenhuma ocorrência';

    return Object.assign(rule, {
      horizon: {
        months: meses,
        materializedThrough: rule.materializedThrough,
        criterion:
          'Materializa até onde alguma tela existente consegue pedir — o ' +
          'orçamento e a fatura são mensais e o relatório fiscal é anual.' +
          (cartao
            ? ' Em cartão o horizonte é curto de propósito: a fatura de ' +
              'cada ocorrência é congelada quando ela nasce, e uma janela ' +
              'longa congelaria muitos meses com uma regra de fechamento ' +
              'que ainda pode mudar.'
            : ''),
        provisional: true as const,
      },
      answers:
        `Quanto ${rule.type === RecurrenceKind.INCOME ? 'entra' : 'sai'} ` +
        `de R$ ${dinheiroBr(rule.amount)} por causa desta regra, e em que ` +
        `meses — os lançamentos já estão lá, ${ate}.`,
      doesNotAnswer:
        'Os meses além do horizonte ainda não existem como lançamento: ' +
        'eles nascem quando a série for lida de novo, e nascem com o ' +
        'valor que a regra tiver NAQUELE momento. Duas consequências para ' +
        'quem soma: o resumo de lançamentos SEM mês passa a incluir os ' +
        'meses futuros já gerados, e o orçamento de um mês futuro passa a ' +
        'ter gasto previsto antes de o mês chegar. Nos dois casos o número ' +
        'está certo e a pergunta é outra — é gasto PREVISTO, não gasto ' +
        'acontecido.',
    });
  }
}

/**
 * As razões da suspensão, num lugar só.
 *
 * Elas são escritas por DOIS caminhos — o arquivamento, que suspende na hora,
 * e o gerador, que suspende ao encontrar o cadastro arquivado — e a frase
 * chega à TELA como veio. Duas cópias divergiriam na primeira reescrita, e a
 * pessoa veria motivos diferentes para a mesma coisa conforme por onde
 * passou.
 */
function motivoDaConta(nome: string): string {
  return (
    `A conta "${nome}" foi arquivada, e conta arquivada não recebe ` +
    'lançamento novo. Nenhuma ocorrência nova é criada enquanto isso. ' +
    'Desarquive a conta e retome a regra.'
  );
}

function motivoDaCategoria(nome: string): string {
  return (
    `A categoria "${nome}" foi arquivada, e categoria arquivada não recebe ` +
    'lançamento novo. Nenhuma ocorrência nova é criada enquanto isso. ' +
    'Desarquive a categoria, ou troque a categoria da regra, e retome.'
  );
}
