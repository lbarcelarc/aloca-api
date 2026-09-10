import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import {
  matchesCategoryType,
  Transaction,
  TransactionKind,
  TransactionStatus,
} from './entities/transaction.entity';
import { Category } from './entities/category.entity';
import { Account } from '../accounts/entities/account.entity';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { CreateTransferDto } from './dto/create-transfer.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { UpdateTransactionSeriesDto } from './dto/update-transaction-series.dto';
import { MarkTransactionPaidDto } from './dto/mark-paid.dto';
import { FindTransactionsQueryDto } from './dto/find-transactions-query.dto';
import {
  TransactionsSummary,
  TransactionsSummaryBalance,
  TransactionsSummaryByCategory,
  TransactionsSummaryCategorySlice,
  TransactionsSummaryCounts,
  TransactionsSummaryQueryDto,
  TransactionsSummaryTotals,
} from './dto/transactions-summary.dto';
import { splitInstallments } from './utils/installment.util';
import { CreateCardPurchaseDto } from './dto/create-card-purchase.dto';
import { isCreditCard } from '../accounts/entities/account.entity';
import { placeCardPurchase } from '../accounts/utils/invoice.util';
import { addMonths, normalizeToFirstOfMonth } from './utils/date.util';
import { conflict, semCampo } from '../common/http/conflict';
import { RecurrencesService } from '../recurrences/recurrences.service';
import { RecurrenceRule } from '../recurrences/entities/recurrence-rule.entity';

interface SummaryRow {
  type: TransactionKind;
  status: TransactionStatus;
  sum: string | null;
  count: string;
  sumIn: string | null;
  countIn: string;
  sumOut: string | null;
  countOut: string;
}

interface SummaryColumns {
  sum: 'sum' | 'sumIn' | 'sumOut';
  count: 'count' | 'countIn' | 'countOut';
}

/** Uma linha do GROUP BY por categoria (a segunda agregação do resumo). */
interface CategoryRow {
  categoryId: number | null;
  /**
   * Nome congelado, e só preenchido no grupo ÓRFÃO. Está no GROUP BY para
   * que duas despesas de categorias excluídas diferentes não colapsem numa
   * fatia só — informação que o snapshot existe justamente para preservar.
   */
  orphanName: string | null;
  /**
   * Snapshot de qualquer linha do grupo, usado só como último recurso de
   * nome quando a categoria não é encontrada nem com `withDeleted`. Estado
   * impossível hoje; patrimônio e gasto não somem em silêncio nem no
   * caminho impossível.
   */
  fallbackName: string | null;
  pending: string | null;
  paid: string | null;
  canceled: string | null;
  pendingCount: string;
  paidCount: string;
  canceledCount: string;
}

const ROW_COLUMNS: SummaryColumns = { sum: 'sum', count: 'count' };
const IN_LEG_COLUMNS: SummaryColumns = { sum: 'sumIn', count: 'countIn' };
const OUT_LEG_COLUMNS: SummaryColumns = { sum: 'sumOut', count: 'countOut' };

@Injectable()
export class TransactionsService {
  constructor(
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
    private readonly recurrences: RecurrencesService,
    @InjectRepository(RecurrenceRule)
    private readonly rules: Repository<RecurrenceRule>,
  ) {}

  /**
   * O par (status, paidAt) de um lançamento que pode nascer pago.
   *
   * Existe como função, e não como duas linhas repetidas em `create` e
   * `createTransfer`, porque o par tem de andar junto: `PAID` sem `paidAt`
   * é uma linha que entra no saldo sem dizer quando, e `paidAt` com
   * `PENDING` é uma data de pagamento que não aconteceu. Escrito duas
   * vezes, um dos dois lados divergiria na primeira mudança.
   */
  private nascimento(paidAt?: string): {
    status: TransactionStatus;
    paidAt: Date | null;
  } {
    return paidAt
      ? { status: TransactionStatus.PAID, paidAt: new Date(paidAt) }
      : { status: TransactionStatus.PENDING, paidAt: null };
  }

  async create(
    userId: number,
    dto: CreateTransactionDto,
  ): Promise<Transaction[]> {
    const category = await this.categories.findOne({
      where: { id: dto.categoryId, userId },
    });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    if (category.type !== dto.type) {
      throw new BadRequestException(
        'O tipo da transação não corresponde ao tipo da categoria',
      );
    }
    this.assertCategoryNotArchived(category);

    const account = await this.findAccount(dto.accountId, userId);
    this.assertAccountNotArchived(account);
    this.assertNotCreditCard(account);

    const installmentTotal = dto.installmentTotal ?? 1;

    // "JÁ PAGUEI" SOBRE UM PARCELAMENTO NÃO TEM UMA LEITURA SÓ, e por isso
    // é recusa e não escolha: marcar as doze parcelas quitaria um ano de
    // dívida futura de uma vez; marcar só a primeira é regra que ninguém
    // pediu. Escolher uma em silêncio entregaria a metade dos clientes o
    // oposto do que quis, sem nada na resposta acusando.
    if (dto.paidAt && installmentTotal > 1) {
      throw new BadRequestException(
        'Um lançamento parcelado não pode nascer pago: cada parcela tem o ' +
          'vencimento dela, e marcar todas de uma vez quitaria as futuras. ' +
          'Crie o parcelamento e marque como paga a parcela que já foi paga.',
      );
    }

    const nascimento = this.nascimento(dto.paidAt);
    const totalAmount = new Decimal(dto.amount);
    const installmentAmounts = splitInstallments(totalAmount, installmentTotal);

    const firstCompetence = normalizeToFirstOfMonth(dto.competenceDate);

    const rows: Transaction[] = [];
    let parentId: number | null = null;

    for (let i = 0; i < installmentTotal; i++) {
      const tx = this.transactions.create({
        userId,
        // O DTO restringe a INCOME/EXPENSE (transferência tem endpoint
        // próprio); os enums são distintos, mas os valores coincidem.
        type: dto.type as unknown as TransactionKind,
        status: nascimento.status,
        paidAt: nascimento.paidAt,
        amount: installmentAmounts[i],
        description: dto.description,
        categoryId: category.id,
        categoryNameSnapshot: category.name,
        // Todas as parcelas nascem na MESMA conta: o parcelamento é um
        // compromisso único quebrado em competências, não N decisões de
        // pagamento independentes. Mover uma parcela de conta depois é
        // edição normal, uma a uma.
        accountId: account.id,
        destinationAccountId: null,
        competenceDate: addMonths(firstCompetence, i),
        dueDate: addMonths(dto.dueDate, i),
        parentTransactionId: parentId,
        installmentNumber: i + 1,
        installmentTotal,
        installmentPlanAmount:
          i === 0 && installmentTotal > 1 ? totalAmount : null,
        notes: dto.notes ?? null,
      });

      const saved: Transaction = await this.transactions.save(tx);
      if (i === 0) parentId = saved.id;
      rows.push(saved);
    }

    return rows;
  }

  /**
   * Compra no cartão de crédito.
   *
   * TRÊS COISAS SÃO DIFERENTES de um lançamento comum, e todas saem da
   * mesma ideia: no cartão o dinheiro anda em dois momentos, e esta linha
   * registra o PRIMEIRO.
   *
   * 1. **A fatura é derivada da data da compra**, pela regra de
   *    fechamento do cartão, e o resultado fica CONGELADO em
   *    `competenceDate`. Mudar o fechamento depois não reatribui nada —
   *    ver o docblock de `Account.closingDay`.
   * 2. **Nasce PAID, com `paidAt` = data da compra.** Precedente direto do
   *    movimento de caixa da operação (Bloco 3c): "operação é fato
   *    consumado, e transferência PENDING não moveria saldo nenhum". No
   *    cartão o dinheiro andou de verdade na hora da compra — do limite
   *    para o lojista. O que ainda não andou é o pagamento ao banco, e
   *    esse é o outro evento, com linha própria.
   * 3. **É EXPENSE, e o pagamento da fatura é TRANSFER.** A despesa é
   *    registrada UMA vez, aqui. Lançar o pagamento da fatura como
   *    despesa contaria o mesmo gasto duas vezes e inutilizaria o
   *    relatório por categoria em todo mês com fatura — terceira
   *    ocorrência do mesmo padrão (par receita/despesa no 3b, aporte como
   *    despesa no 3c).
   *
   * A alternativa que foi descartada: nascer PENDING e virar PAID quando
   * a fatura fosse paga. Quitar uma fatura passaria a ter que virar N
   * linhas de uma vez, e meia virada deixa dinheiro sumido — o problema
   * que a transferência de UMA linha só existe para não ter.
   *
   * Consequência assumida: um 12x deixa as 12 parcelas PAGAS de cara, e o
   * saldo do cartão mostra os R$ 1.200 inteiros, não R$ 100. É o número
   * certo — o limite foi comprometido inteiro hoje, que é o que o cartão
   * real mostra. A fatura de cada mês continua em R$ 100, porque ela
   * agrupa por competência.
   */
  async createCardPurchase(
    userId: number,
    dto: CreateCardPurchaseDto,
  ): Promise<Transaction[]> {
    const category = await this.categories.findOne({
      where: { id: dto.categoryId, userId },
    });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    if (category.type !== dto.type) {
      throw new BadRequestException(
        'O tipo da transação não corresponde ao tipo da categoria',
      );
    }
    this.assertCategoryNotArchived(category);

    const card = await this.findAccount(dto.accountId, userId);
    this.assertAccountNotArchived(card);
    if (!isCreditCard(card)) {
      throw new BadRequestException(
        `"${card.name}" não é um cartão de crédito. Em conta de caixa o ` +
          'lançamento é uma despesa ou receita comum, com competência e ' +
          'vencimento informados — aqui os dois saem do fechamento do cartão.',
      );
    }

    const invoice = placeCardPurchase(dto.purchaseDate, {
      closingDay: card.closingDay!,
      dueDay: card.dueDay!,
    });

    const installmentTotal = dto.installmentTotal ?? 1;
    const totalAmount = new Decimal(dto.amount);
    const installmentAmounts = splitInstallments(totalAmount, installmentTotal);
    // A data da compra vale para TODAS as parcelas: o fato aconteceu uma
    // vez. O que anda mês a mês é a fatura em que cada parcela cai.
    const purchasedAt = new Date(`${dto.purchaseDate}T00:00:00.000Z`);

    const rows: Transaction[] = [];
    let parentId: number | null = null;

    for (let i = 0; i < installmentTotal; i++) {
      const tx = this.transactions.create({
        userId,
        type: dto.type as unknown as TransactionKind,
        status: TransactionStatus.PAID,
        paidAt: purchasedAt,
        amount: installmentAmounts[i],
        description: dto.description,
        categoryId: category.id,
        categoryNameSnapshot: category.name,
        accountId: card.id,
        destinationAccountId: null,
        // `addMonths` sempre a partir do ORIGINAL, nunca do anterior: é o
        // que impede o drift de 31/01 -> 28/02 -> 28/03 no vencimento.
        competenceDate: addMonths(invoice.referenceMonth, i),
        dueDate: addMonths(invoice.dueDate, i),
        parentTransactionId: parentId,
        installmentNumber: i + 1,
        installmentTotal,
        installmentPlanAmount:
          i === 0 && installmentTotal > 1 ? totalAmount : null,
        notes: dto.notes ?? null,
      });

      const saved: Transaction = await this.transactions.save(tx);
      if (i === 0) parentId = saved.id;
      rows.push(saved);
    }

    return rows;
  }

  /**
   * Transferência entre contas do próprio usuário.
   *
   * UM registro com origem (`accountId`) e destino
   * (`destinationAccountId`), nunca duas linhas ligadas por um id de
   * grupo — ver o docblock de `Transaction.destinationAccountId`.
   *
   * Não tem categoria, e é isso que a mantém fora do relatório de gasto:
   * o `spent` do orçamento agrupa por `categoryId`, então transferência
   * cai num grupo nulo que nenhum orçamento consulta. Fora por
   * construção, não por filtro que alguém precise lembrar de manter.
   *
   * Nasce PENDING, como todo lançamento: o dinheiro só troca de conta no
   * saldo quando ela é marcada como paga. Enquanto isso, não está em
   * nenhuma das duas — o que é a verdade de uma transferência agendada.
   */
  async createTransfer(
    userId: number,
    dto: CreateTransferDto,
  ): Promise<Transaction> {
    if (dto.fromAccountId === dto.toAccountId) {
      throw new BadRequestException(
        'A conta de origem e a de destino precisam ser diferentes',
      );
    }

    const [from, to] = await Promise.all([
      this.findAccount(dto.fromAccountId, userId),
      this.findAccount(dto.toAccountId, userId),
    ]);
    // As DUAS contas precisam estar ativas: transferência é lançamento
    // novo nas duas pontas.
    this.assertAccountNotArchived(from);
    this.assertAccountNotArchived(to);

    // Sair DE um cartão é saque no crédito ou pagar cartão com cartão.
    // Nenhum dos dois é dinheiro andando entre contas próprias — o
    // primeiro é empréstimo com juros que o sistema não modela, o segundo
    // é dívida trocando de credor. Recusar é honesto; aceitar deixaria o
    // saldo certo e o significado errado.
    if (isCreditCard(from)) {
      throw new BadRequestException(
        `"${from.name}" é um cartão de crédito e não pode ser a ORIGEM de ` +
          'uma transferência. Pagar a fatura é transferir DA conta bancária ' +
          'PARA o cartão; saque no crédito e pagamento de cartão com cartão ' +
          'estão fora do escopo.',
      );
    }

    const nascimento = this.nascimento(dto.paidAt);
    const transfer = this.transactions.create({
      userId,
      type: TransactionKind.TRANSFER,
      status: nascimento.status,
      paidAt: nascimento.paidAt,
      amount: new Decimal(dto.amount),
      description: dto.description,
      categoryId: null,
      categoryNameSnapshot: null,
      accountId: from.id,
      destinationAccountId: to.id,
      // QUANDO O DESTINO É UM CARTÃO, esta competência é o VÍNCULO com a
      // fatura que está sendo quitada: a fatura derivada soma os
      // pagamentos que têm a competência dela. Sai de graça no campo que
      // já existia, sem coluna nova.
      //
      // É convenção de service, não garantia de banco — nada no CHECK
      // impede uma competência errada. Um `settlesInvoiceMonth` explícito
      // não seria mais forte (também é uma data solta), e um `invoiceId`
      // só existiria com a tabela de faturas que este bloco recusou.
      competenceDate: normalizeToFirstOfMonth(dto.competenceDate),
      dueDate: dto.dueDate,
      parentTransactionId: null,
      installmentNumber: 1,
      installmentTotal: 1,
      installmentPlanAmount: null,
      notes: dto.notes ?? null,
    });

    return this.transactions.save(transfer);
  }

  /**
   * ⚠️ ESTA LEITURA PODE GRAVAR, e é deliberado.
   *
   * Não há CRON neste projeto, então a série recorrente avança no
   * preenchimento preguiçoso, no desenho de `index_rates`. Pedir um mês
   * além do horizonte é o gatilho: sem ele, `?month=2028-03` viria vazio
   * para uma regra sem fim, e o vazio seria indistinguível de "não há
   * nada nesse mês".
   *
   * A gravação é `ON CONFLICT DO NOTHING` sobre a unique da ocorrência —
   * a defesa que este projeto já teve que aplicar duas vezes depois do
   * defeito (o 409 do relatório anual frio e o da cobertura do CDI), e
   * que aqui está desde o primeiro dia.
   */
  async findAll(
    userId: number,
    query: FindTransactionsQueryDto,
  ): Promise<Transaction[]> {
    if (query.month) await this.recurrences.topUp(userId, query.month);

    const qb = this.transactions
      .createQueryBuilder('t')
      .where('t.userId = :userId', { userId })
      .orderBy('t.dueDate', 'ASC');

    if (query.month) {
      qb.andWhere('t.competenceDate = :month', {
        month: normalizeToFirstOfMonth(query.month),
      });
    }
    if (query.status) {
      qb.andWhere('t.status = :status', { status: query.status });
    }
    if (query.type) {
      qb.andWhere('t.type = :type', { type: query.type });
    }
    if (query.categoryId) {
      qb.andWhere('t.categoryId = :categoryId', {
        categoryId: query.categoryId,
      });
    }
    if (query.accountId) {
      // Casa também o DESTINO: o extrato de uma conta precisa mostrar a
      // transferência que entrou nela, não só a que saiu.
      qb.andWhere(
        '(t.accountId = :accountId OR t.destinationAccountId = :accountId)',
        { accountId: query.accountId },
      );
    }

    const rows = await qb.getMany();
    return this.attachRecurrences(rows, userId);
  }

  /**
   * ⚠️ A REGRA É CARREGADA À PARTE, EM LOTE, COM `withDeleted: true` — e as
   * três coisas são a mesma lição, aprendida caro.
   *
   * Uma regra EXCLUÍDA deixa as ocorrências passadas em pé, com o vínculo
   * preservado (é o desenho: nulá-lo perderia "esta despesa era o
   * aluguel"). Então a linha viva apontando para regra apagada é o estado
   * NORMAL, não a exceção.
   *
   *  - `relations: ['recurrence']` num `find` não serve: `withDeleted`
   *    ali vale para a consulta INTEIRA e traria de volta os lançamentos
   *    soft-deletados junto. Carregar à parte é o que separa as duas
   *    coisas.
   *  - sem `withDeleted`, a regra viria nula e a linha perderia a origem —
   *    ou, num `innerJoin`, a linha SUMIRIA da lista. É o defeito da
   *    corretora apagada derrubando `listPositions` e o dashboard junto.
   *  - EM LOTE, e não uma consulta por linha: leitura de coleção não pode
   *    custar N idas ao banco.
   *
   * O `deletedAt` da regra viaja no payload de propósito, como o do ativo
   * e o da corretora: é o que permite à tela dizer "regra encerrada" em
   * vez de exibir um vínculo que já não gera nada.
   */
  private async attachRecurrences(
    rows: Transaction[],
    userId: number,
  ): Promise<Transaction[]> {
    const ids = [...new Set(rows.map((t) => t.recurrenceId).filter(Boolean))];
    if (ids.length === 0) return rows;

    const rules = await this.rules.find({
      where: { id: In(ids as number[]), userId },
      withDeleted: true,
    });
    const porId = new Map(rules.map((r) => [r.id, r]));

    for (const row of rows) {
      if (row.recurrenceId === null) continue;
      const rule = porId.get(row.recurrenceId);
      // Regra sumida DE VEZ é estado impossível (a FK é SET NULL e a
      // exclusão é soft), e mesmo assim a linha não some da lista: ela é
      // um lançamento de verdade, e perder a origem é menos grave que
      // perder o lançamento.
      Object.assign(row, {
        recurrence: rule
          ? {
              id: rule.id,
              description: rule.description,
              deletedAt: rule.deletedAt,
            }
          : null,
      });
    }
    return rows;
  }

  /**
   * Agregado mensal de receitas e despesas. Existe porque o front não pode
   * somar dinheiro: `GET /transactions` devolve a lista crua, e somar em JS
   * significa float — proibido em valor monetário neste projeto.
   *
   * Duas regras de negócio embutidas, ambas deliberadas:
   *
   * 1. `total` = PENDING + PAID. CANCELED aparece no payload (a tela quer
   *    poder mostrá-lo) mas nunca é somado: transação cancelada não é
   *    dinheiro que entrou nem saiu.
   * 2. Cada parcela conta como uma linha, que é como o parcelamento já vive
   *    no banco — somar a série inteira aqui contaria meses futuros no mês
   *    corrente.
   *
   * Uma única query com GROUP BY: o SUM sai do Postgres como string e entra
   * direto em Decimal, sem passar por number em momento nenhum.
   */
  async getSummary(
    userId: number,
    query: TransactionsSummaryQueryDto = {},
  ): Promise<TransactionsSummary> {
    const { month, accountId, categoryId } = query;
    const referenceMonth = month ? normalizeToFirstOfMonth(month) : null;

    // Mesmo gatilho de `findAll`: um resumo de mês além do horizonte não
    // pode vir zerado só porque as ocorrências ainda não nasceram. Sem
    // `month` não há top-up — o horizonte já cobre o que a soma geral
    // enxerga, e gerar aqui seria escrever a cada abertura da tela.
    if (month) await this.recurrences.topUp(userId, month);

    // Direção da transferência EM RELAÇÃO ao recorte pedido. Filtrando por
    // uma conta, a perna de saída é a que tem a conta na origem e a de
    // entrada é a que tem a conta no destino; sem filtro, é a existência
    // de cada lado que decide.
    const outLeg = accountId
      ? `t.type = 'TRANSFER' AND t."accountId" = :accountId`
      : `t.type = 'TRANSFER' AND t."accountId" IS NOT NULL`;
    const inLeg = accountId
      ? `t.type = 'TRANSFER' AND t."destinationAccountId" = :accountId`
      : `t.type = 'TRANSFER' AND t."destinationAccountId" IS NOT NULL`;

    const qb = this.transactions
      .createQueryBuilder('t')
      .select('t.type', 'type')
      .addSelect('t.status', 'status')
      .addSelect('SUM(t.amount)', 'sum')
      .addSelect('COUNT(*)', 'count')
      .addSelect(`SUM(t.amount) FILTER (WHERE ${inLeg})`, 'sumIn')
      .addSelect(`COUNT(*) FILTER (WHERE ${inLeg})`, 'countIn')
      .addSelect(`SUM(t.amount) FILTER (WHERE ${outLeg})`, 'sumOut')
      .addSelect(`COUNT(*) FILTER (WHERE ${outLeg})`, 'countOut')
      .where('t.userId = :userId', { userId })
      .groupBy('t.type')
      .addGroupBy('t.status');

    if (referenceMonth) {
      qb.andWhere('t.competenceDate = :referenceMonth', { referenceMonth });
    }
    if (accountId) {
      // OS DOIS LADOS. Filtrar só por `accountId` contava apenas a perna
      // de DÉBITO: transferência recebida some, e o crédito de uma venda
      // de ativo — que tem `accountId` nulo e a conta no destino — some
      // por inteiro. Não é o problema de produto cartesiano que o UNION
      // ALL resolveu no saldo (aqui não há join para multiplicar linha
      // nenhuma); é a mesma família de erro, olhar um lado de uma coisa
      // que tem dois.
      qb.andWhere(
        '(t."accountId" = :accountId OR t."destinationAccountId" = :accountId)',
        { accountId },
      );
    }

    if (categoryId) {
      qb.andWhere('t."categoryId" = :categoryId', { categoryId });
    }

    const rows = await qb.getRawMany<SummaryRow>();

    const summary = new TransactionsSummary();
    summary.referenceMonth = referenceMonth;
    // TRANSFER fica fora de income/expense por CONSTRUÇÃO: os dois são
    // montados selecionando o próprio tipo, então quem não é nenhum dos
    // dois nunca entra. Não existe filtro para alguém esquecer de manter.
    summary.income = this.buildTotals(rows, TransactionKind.INCOME);
    summary.expense = this.buildTotals(rows, TransactionKind.EXPENSE);
    // Informativo, e fora de `balance`: transferência não é dinheiro que
    // entrou nem saiu do patrimônio, é o mesmo dinheiro mudando de conta.
    // Mesmo tratamento que CANCELED já tinha.
    summary.transfers = this.buildTotals(rows, TransactionKind.TRANSFER);
    // A quebra por direção existe porque um total de transferências que
    // mistura entrada e saída não significa nada: R$ 0 tanto pode ser
    // "não houve movimento" quanto "entrou e saiu o mesmo valor".
    summary.transfersIn = this.buildTotals(
      rows,
      TransactionKind.TRANSFER,
      IN_LEG_COLUMNS,
    );
    summary.transfersOut = this.buildTotals(
      rows,
      TransactionKind.TRANSFER,
      OUT_LEG_COLUMNS,
    );

    summary.balance = new TransactionsSummaryBalance();
    summary.balance.pending = summary.income.pending.minus(
      summary.expense.pending,
    );
    summary.balance.paid = summary.income.paid.minus(summary.expense.paid);
    summary.balance.total = summary.income.total.minus(summary.expense.total);

    summary.byCategory = await this.buildByCategory(userId, summary.expense, {
      referenceMonth,
      accountId,
      categoryId,
    });

    return summary;
  }

  /**
   * Decomposição de `expense` por categoria, para a barra empilhada da tela
   * Início. Barra que não soma o total é número mentindo com aparência de
   * rigor, então o bloco carrega a própria conferência.
   *
   * SEGUNDA agregação, e de propósito: acrescentar `categoryId` ao GROUP BY
   * da query principal multiplicaria as linhas de receita e transferência e
   * quebraria os FILTER de direção. Duas agregações independentes sobre as
   * mesmas linhas também é o que torna `difference` um cruzamento de
   * verdade, e não uma tautologia.
   *
   * As três decisões de conteúdo:
   *
   * 1. TRANSFER não aparece e não precisa de filtro para isso: a seleção é
   *    por `type = EXPENSE`, então quem não é despesa nunca entra. Mesma
   *    construção do resto do resumo.
   * 2. Categoria ARQUIVADA entra normalmente, marcada. Arquivar impede
   *    lançamento novo; não apaga o mês passado. Omiti-la faria as partes
   *    deixarem de somar o total, que é o defeito que este bloco existe
   *    para não ter.
   * 3. Despesa SEM categoria (`categoryId` nulo, possível pelo
   *    `ON DELETE SET NULL`) vira fatia própria com o nome congelado em
   *    `categoryNameSnapshot`, uma por nome distinto. O CHECK garante que
   *    toda não-transferência tem snapshot, então essa fatia nunca nasce
   *    anônima.
   */
  private async buildByCategory(
    userId: number,
    expense: TransactionsSummaryTotals,
    filters: {
      referenceMonth: string | null;
      accountId?: number;
      categoryId?: number;
    },
  ): Promise<TransactionsSummaryByCategory> {
    const qb = this.transactions
      .createQueryBuilder('t')
      .select('t."categoryId"', 'categoryId')
      .addSelect(
        `CASE WHEN t."categoryId" IS NULL THEN t."categoryNameSnapshot" END`,
        'orphanName',
      )
      .addSelect('MIN(t."categoryNameSnapshot")', 'fallbackName')
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'PENDING'), 0)`,
        'pending',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'PAID'), 0)`,
        'paid',
      )
      .addSelect(
        `COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'CANCELED'), 0)`,
        'canceled',
      )
      .addSelect(`COUNT(*) FILTER (WHERE t.status = 'PENDING')`, 'pendingCount')
      .addSelect(`COUNT(*) FILTER (WHERE t.status = 'PAID')`, 'paidCount')
      .addSelect(
        `COUNT(*) FILTER (WHERE t.status = 'CANCELED')`,
        'canceledCount',
      )
      .where('t.userId = :userId', { userId })
      .andWhere('t.type = :expenseType', {
        expenseType: TransactionKind.EXPENSE,
      })
      .groupBy('t."categoryId"')
      .addGroupBy(
        `CASE WHEN t."categoryId" IS NULL THEN t."categoryNameSnapshot" END`,
      );

    if (filters.referenceMonth) {
      qb.andWhere('t.competenceDate = :referenceMonth', {
        referenceMonth: filters.referenceMonth,
      });
    }
    if (filters.accountId) {
      // Só a origem, ao contrário do resumo geral: despesa nunca tem
      // conta de destino (o CHECK a proíbe), então o OR dos dois lados
      // não teria o que casar do outro lado.
      qb.andWhere('t."accountId" = :accountId', {
        accountId: filters.accountId,
      });
    }
    if (filters.categoryId) {
      qb.andWhere('t."categoryId" = :categoryId', {
        categoryId: filters.categoryId,
      });
    }

    const rows = await qb.getRawMany<CategoryRow>();

    // `withDeleted`: a mesma lição do `listPositions` — leitura de coleção
    // não pode morrer, nem perder o nome de uma linha, por causa de um
    // cadastro apagado. A guarda de exclusão impede o caso novo; ela não
    // desfaz o que já foi apagado.
    const ids = rows
      .map((r) => r.categoryId)
      .filter((id): id is number => id !== null);
    const categories = ids.length
      ? await this.categories.find({
          where: { id: In(ids), userId },
          withDeleted: true,
        })
      : [];
    const byId = new Map(categories.map((c) => [c.id, c]));

    const slices = rows.map((row) => {
      const slice = new TransactionsSummaryCategorySlice();
      const category =
        row.categoryId !== null ? byId.get(row.categoryId) : undefined;

      slice.categoryId = category ? row.categoryId : null;
      slice.orphaned = !category;
      slice.name =
        category?.name ?? row.orphanName ?? row.fallbackName ?? 'Sem categoria';
      slice.key = category ? `cat:${category.id}` : `orphan:${slice.name}`;
      slice.color = category?.color ?? null;
      slice.icon = category?.icon ?? null;
      slice.archived = category?.archivedAt != null;

      const totals = new TransactionsSummaryTotals();
      totals.pending = new Decimal(row.pending ?? 0);
      totals.paid = new Decimal(row.paid ?? 0);
      totals.canceled = new Decimal(row.canceled ?? 0);
      totals.total = totals.pending.plus(totals.paid);
      totals.count = new TransactionsSummaryCounts();
      totals.count.pending = Number(row.pendingCount ?? 0);
      totals.count.paid = Number(row.paidCount ?? 0);
      totals.count.canceled = Number(row.canceledCount ?? 0);
      slice.totals = totals;

      return slice;
    });

    // Maior primeiro (é a ordem em que a barra empilhada se lê), com
    // desempate por nome para a ordem ser determinística — sem ele, dois
    // valores iguais trocariam de lugar entre carregamentos.
    slices.sort(
      (a, b) =>
        b.totals.total.comparedTo(a.totals.total) ||
        a.name.localeCompare(b.name, 'pt-BR'),
    );

    const byCategory = new TransactionsSummaryByCategory();
    byCategory.categories = slices;
    byCategory.sum = slices.reduce(
      (acc, s) => acc.plus(s.totals.total),
      new Decimal(0),
    );
    byCategory.expenseTotal = expense.total;
    byCategory.difference = expense.total.minus(byCategory.sum);
    byCategory.closes = byCategory.difference.isZero();

    byCategory.answers = 'Para onde foi o gasto do mês, por categoria.';
    // ⚠️ SEM CRASE E SEM NOME DE CAMPO. Este texto é RENDERIZADO NA TELA como
    // veio — a mesma razão pela qual nenhuma mensagem daqui cita rota. Visto
    // na tela em 02/09/2026: "Cancelados ficam de fora de `total`" saiu com as
    // crases desenhadas e com o nome de uma chave de JSON, para quem só quer
    // saber que cancelado não conta.
    byCategory.doesNotAnswer = [
      'Só despesa: um estorno lançado como receita não reduz a categoria ' +
        'em que a compra entrou, então a fatia dela fica superestimada.',
      'Lançamentos cancelados não entram na soma.',
      'Transferência não aparece: ela não é gasto, e não tem categoria.',
      filters.categoryId
        ? 'Filtrando por uma categoria, a decomposição tem uma fatia só e ' +
          'vale 100% do recorte — ela não diz nada sobre o mês inteiro.'
        : null,
    ]
      .filter((line): line is string => line !== null)
      .join(' ');

    return byCategory;
  }

  private buildTotals(
    rows: SummaryRow[],
    type: TransactionKind,
    columns: SummaryColumns = ROW_COLUMNS,
  ): TransactionsSummaryTotals {
    // Grupo ausente (nenhuma linha daquele tipo/status) é zero, nunca null:
    // a resposta tem sempre a mesma forma, com ou sem movimento no mês.
    const sumOf = (status: TransactionStatus): Decimal => {
      const row = rows.find((r) => r.type === type && r.status === status);
      return new Decimal(row?.[columns.sum] ?? 0);
    };
    const countOf = (status: TransactionStatus): number => {
      const row = rows.find((r) => r.type === type && r.status === status);
      return Number(row?.[columns.count] ?? 0);
    };

    const totals = new TransactionsSummaryTotals();
    totals.pending = sumOf(TransactionStatus.PENDING);
    totals.paid = sumOf(TransactionStatus.PAID);
    totals.canceled = sumOf(TransactionStatus.CANCELED);
    totals.total = totals.pending.plus(totals.paid);

    totals.count = new TransactionsSummaryCounts();
    totals.count.pending = countOf(TransactionStatus.PENDING);
    totals.count.paid = countOf(TransactionStatus.PAID);
    totals.count.canceled = countOf(TransactionStatus.CANCELED);

    return totals;
  }

  async findOne(id: number, userId: number): Promise<Transaction> {
    const tx = await this.transactions.findOne({ where: { id, userId } });
    if (!tx) throw new NotFoundException('Transação não encontrada');
    return tx;
  }

  async update(
    id: number,
    userId: number,
    dto: UpdateTransactionDto,
  ): Promise<Transaction> {
    const tx = await this.findOne(id, userId);
    this.assertNotOperationBound(tx);
    this.assertEditable(tx);

    if (dto.categoryId && dto.categoryId !== tx.categoryId) {
      this.assertNotTransfer(
        tx,
        'Transferência não tem categoria: ela não é gasto, e é por isso ' +
          'que fica fora do relatório por categoria.',
      );
      const category = await this.categories.findOne({
        where: { id: dto.categoryId, userId },
      });
      if (!category) throw new NotFoundException('Categoria não encontrada');
      if (!matchesCategoryType(category.type, tx.type)) {
        throw new BadRequestException(
          'O tipo da categoria não corresponde ao tipo da transação',
        );
      }
      this.assertCategoryNotArchived(category);
      tx.categoryId = category.id;
      tx.categoryNameSnapshot = category.name;
    }

    if (dto.accountId && dto.accountId !== tx.accountId) {
      const account = await this.findAccount(dto.accountId, userId);
      this.assertAccountNotArchived(account);
      tx.accountId = account.id;
    }

    if (
      dto.destinationAccountId &&
      dto.destinationAccountId !== tx.destinationAccountId
    ) {
      if (tx.type !== TransactionKind.TRANSFER) {
        throw new BadRequestException('Só transferência tem conta de destino');
      }
      const destination = await this.findAccount(
        dto.destinationAccountId,
        userId,
      );
      this.assertAccountNotArchived(destination);
      tx.destinationAccountId = destination.id;
    }

    if (
      tx.type === TransactionKind.TRANSFER &&
      tx.destinationAccountId === tx.accountId
    ) {
      // Pode acontecer trocando só uma das pontas para o valor da outra.
      // O CHECK do banco recusaria de qualquer forma; aqui vira 400 com
      // mensagem, em vez de 500 vazando erro de constraint.
      throw new BadRequestException(
        'A conta de origem e a de destino precisam ser diferentes',
      );
    }

    if (dto.description !== undefined) tx.description = dto.description;
    if (dto.amount !== undefined) tx.amount = new Decimal(dto.amount);
    if (dto.dueDate !== undefined) tx.dueDate = dto.dueDate;
    if (dto.notes !== undefined) tx.notes = dto.notes;

    return this.transactions.save(tx);
  }

  /**
   * Edição em lote: só afeta a parcela alvo e as futuras da mesma série que
   * ainda estejam PENDING. Parcelas pagas/canceladas nunca são tocadas.
   */
  async updateSeries(
    id: number,
    userId: number,
    dto: UpdateTransactionSeriesDto,
  ): Promise<Transaction[]> {
    const anchor = await this.findOne(id, userId);
    this.assertNotOperationBound(anchor);

    // ⚠️ SÉRIE DE RECORRÊNCIA TEM OUTRO CAMINHO, e não é organização: aqui
    // a edição em lote alcança só as linhas que EXISTEM, e uma série
    // recorrente tem uma segunda metade — a regra, que fabrica as que
    // ainda não existem. Tratá-la por este caminho faria o valor novo
    // valer até o horizonte e o antigo VOLTAR depois dele.
    if (anchor.recurrenceId !== null) {
      return this.updateRecurrenceSeries(anchor, userId, dto);
    }

    if (dto.amount !== undefined) {
      throw new BadRequestException(
        'O valor de uma parcela não se edita em lote: ele vem da divisão ' +
          'do total do plano, e mudar uma sem redividir faria a soma das ' +
          'parcelas deixar de ser o que foi comprado. Edite a parcela ' +
          'sozinha, ou exclua o parcelamento e lance de novo com o total ' +
          'certo.',
      );
    }

    const rootId = anchor.parentTransactionId ?? anchor.id;

    const series = await this.transactions.find({
      where: [
        { id: rootId, userId },
        { parentTransactionId: rootId, userId },
      ],
    });

    let category: Category | null = null;
    if (dto.categoryId) {
      category = await this.categories.findOne({
        where: { id: dto.categoryId, userId },
      });
      if (!category) throw new NotFoundException('Categoria não encontrada');
      this.assertCategoryNotArchived(category);
    }

    const editable = series.filter(
      (t) =>
        t.installmentNumber >= anchor.installmentNumber &&
        t.status === TransactionStatus.PENDING,
    );

    for (const tx of editable) {
      if (category) {
        this.assertNotTransfer(
          tx,
          'Transferência não tem categoria: ela não é gasto, e é por isso ' +
            'que fica fora do relatório por categoria.',
        );
        if (!matchesCategoryType(category.type, tx.type)) {
          throw new BadRequestException(
            'O tipo da categoria não corresponde ao tipo da transação',
          );
        }
        tx.categoryId = category.id;
        tx.categoryNameSnapshot = category.name;
      }
      if (dto.description !== undefined) tx.description = dto.description;
      if (dto.notes !== undefined) tx.notes = dto.notes;
    }

    return this.transactions.save(editable);
  }

  /**
   * "Esta e as futuras" numa série de RECORRÊNCIA.
   *
   * Delega ao `RecurrencesService` porque as duas metades — a regra e as
   * ocorrências já geradas — precisam mudar na MESMA transação de banco,
   * e a regra não é assunto deste service. Depois relê as linhas para
   * devolver o mesmo formato que o parcelamento devolve.
   *
   * A âncora é a COMPETÊNCIA, não `installmentNumber`: numa série sem fim
   * não existe numeração, e o CHECK
   * `chk_transactions_recurrence_shape` garante que ocorrência nunca é
   * parcela (`installmentNumber` é sempre 1 nela).
   */
  private async updateRecurrenceSeries(
    anchor: Transaction,
    userId: number,
    dto: UpdateTransactionSeriesDto,
  ): Promise<Transaction[]> {
    const alcance = await this.recurrences.updateFromOccurrence(
      anchor.recurrenceId!,
      userId,
      anchor.competenceDate,
      {
        amount: dto.amount,
        description: dto.description,
        categoryId: dto.categoryId,
        notes: dto.notes,
      },
    );

    return this.transactions.find({
      where: {
        userId,
        recurrenceId: anchor.recurrenceId!,
        status: TransactionStatus.PENDING,
        competenceDate: MoreThanOrEqual(alcance.fromCompetence),
      },
      order: { competenceDate: 'ASC' },
    });
  }

  async markPaid(
    id: number,
    userId: number,
    dto: MarkTransactionPaidDto,
  ): Promise<Transaction> {
    const tx = await this.findOne(id, userId);
    this.assertNotOperationBound(tx);
    if (tx.status !== TransactionStatus.PENDING) {
      throw new BadRequestException(
        'Só é possível marcar como paga uma transação PENDING',
      );
    }
    tx.status = TransactionStatus.PAID;
    tx.paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
    return this.transactions.save(tx);
  }

  /**
   * Desfaz o pagamento: PAID volta a PENDING e `paidAt` volta a null.
   *
   * É a saída para corrigir (ou excluir) um lançamento já pago, que a
   * `assertEditable` bloqueia. Sem ela, um valor digitado errado e já pago
   * mentiria no saldo para sempre — o saldo é DERIVADO das transações
   * desde o Bloco 3, então lançamento errado não é mais só uma linha
   * errada numa lista, é o número herói da tela inicial mentindo.
   *
   * Por que esta forma, e não as outras três que foram consideradas:
   *
   * - **Editar PAID direto** afrouxaria a `assertEditable`, que é
   *   princípio desde a Fase 1, e faria o saldo pular do valor errado
   *   para o certo sem passar por um estado honesto.
   * - **Lançamento de ajuste** (o padrão do saldo inicial da conta)
   *   consertaria o saldo estragando o relatório de categoria: como
   *   `amount` é sempre positivo e o sinal vem do `type`, corrigir uma
   *   despesa de 150 para 120 exigiria uma RECEITA de 30, e o mês
   *   passaria a mostrar 150 de gasto naquela categoria.
   * - **Estorno + relançamento** piora a mesma distorção e gasta três
   *   linhas para representar um evento só.
   *
   * A distinção que decide qual usar: isto aqui é para erro de REGISTRO
   * (anotou errado o que aconteceu uma vez). Diferença REAL — o banco
   * cobrou e estornou depois — são dois eventos no mundo, e o segundo é
   * um lançamento novo comum, que sempre foi possível.
   *
   * `assertEditable` NÃO é afrouxada: PAID continua imutável. O que passa
   * a existir é uma transição de estado com nome, no mesmo formato de
   * `/pay`, `/cancel`, `/archive` e `/unarchive` — a API já é uma máquina
   * de estados com pares, e faltava o par de `/pay`.
   *
   * Não deixa rastro de que houve correção, e isso é consciente: a
   * auditoria saiu no Bloco 1 porque em uso individual o log audita o
   * próprio dono. Se um dia o rastro fizer falta, o lugar barato é uma
   * coluna nesta linha (`lastUnpaidAt`), não um módulo de auditoria de
   * volta.
   */
  async unpay(id: number, userId: number): Promise<Transaction> {
    const tx = await this.findOne(id, userId);
    this.assertNotOperationBound(tx);
    if (tx.status !== TransactionStatus.PAID) {
      throw new BadRequestException(
        'Só é possível desfazer o pagamento de uma transação PAID',
      );
    }
    tx.status = TransactionStatus.PENDING;
    tx.paidAt = null;
    return this.transactions.save(tx);
  }

  async cancel(id: number, userId: number): Promise<Transaction> {
    const tx = await this.findOne(id, userId);
    this.assertNotOperationBound(tx);
    if (tx.status === TransactionStatus.PAID) {
      throw new BadRequestException(
        'Não é possível cancelar uma transação já paga',
      );
    }
    tx.status = TransactionStatus.CANCELED;
    return this.transactions.save(tx);
  }

  async remove(id: number, userId: number): Promise<void> {
    const tx = await this.findOne(id, userId);
    this.assertNotOperationBound(tx);
    if (tx.status === TransactionStatus.PAID) {
      throw new BadRequestException(
        'Não é possível excluir um lançamento já pago. Desfaça o pagamento ' +
          'e exclua em seguida.',
      );
    }
    // softRemove(entity) em vez de softDelete({id}): exclusão pela entity
    // carregada passa pela validação e pelos hooks de entidade do TypeORM,
    // que a exclusão por critério pula.
    await this.transactions.softRemove(tx);
  }

  /**
   * Categoria arquivada não recebe lançamento NOVO — "some da seleção" é
   * regra de servidor, não só de tela: formulário com dado velho em cache,
   * ou chamada direta à API, não podem furar o arquivamento.
   *
   * Só dispara quando o categoryId arquivado vem EXPLICITAMENTE no corpo.
   * Transação existente cuja categoria foi arquivada depois continua
   * editável em valor, descrição e datas — arquivar não congela o passado.
   */
  private assertCategoryNotArchived(category: Category): void {
    if (category.archivedAt) {
      // O cliente ESCOLHEU esta categoria: há campo culpado, e é o seletor
      // que a tela pode destacar.
      throw conflict(
        `A categoria "${category.name}" está arquivada e não aceita ` +
          'lançamentos novos. Desarquive-a ou escolha outra.',
        'categoryId',
      );
    }
  }

  private async findAccount(id: number, userId: number): Promise<Account> {
    const account = await this.accounts.findOne({ where: { id, userId } });
    if (!account) throw new NotFoundException('Conta não encontrada');
    return account;
  }

  /**
   * Conta arquivada não recebe lançamento NOVO, pela mesma razão da
   * categoria arquivada: "some da seleção" é regra de servidor, não só de
   * tela. Lançamento já existente numa conta arquivada depois continua
   * editável — arquivar não congela o passado.
   */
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
   * A transação vinculada a uma operação de investimento PERTENCE À
   * OPERAÇÃO, não ao usuário: nasce, muda e morre com ela, dentro do
   * `OperationsService`. Toda escrita a partir da tela de Lançamentos é
   * recusada, e a mensagem leva ao lugar certo.
   *
   * Sem isso, editar o valor do débito de uma compra deixaria o caixa
   * dizendo uma coisa e o portfólio outra — dois números discordando sobre
   * o mesmo dinheiro, que é o defeito que a ponte veio consertar.
   *
   * Vale para pagar, desfazer pagamento, cancelar, editar e excluir: o
   * movimento não tem vida própria em NENHUMA dessas dimensões.
   */
  /**
   * `POST /transactions` recusa cartão em vez de aceitar e adivinhar.
   *
   * Um lançamento comum traz `competenceDate` e `dueDate` do cliente; no
   * cartão os dois são DERIVADOS do fechamento. Aceitar os do cliente
   * deixaria a compra numa fatura que a regra não escolheu, e ninguém
   * notaria — o valor está certo, só está no mês errado.
   *
   * É a única mudança de contrato desta rota, e é aditiva: só passa a
   * responder 400 para um tipo de conta que não existia antes.
   */
  private assertNotCreditCard(account: Account): void {
    if (isCreditCard(account)) {
      throw new BadRequestException(
        `"${account.name}" é um cartão de crédito: registre como compra ` +
          'no cartão, que deriva a fatura pela data da ' +
          'compra e pelo dia de fechamento. Aqui a competência viria do ' +
          'cliente e a compra cairia numa fatura que a regra não escolheu.',
      );
    }
  }

  private assertNotOperationBound(tx: Transaction): void {
    if (tx.operationId) {
      throw conflict(
        'Este lançamento pertence a uma operação de investimento e não é ' +
          `editável aqui. Altere ou exclua a operação nº ${tx.operationId} — ` +
          'o movimento de caixa segue junto.',
        semCampo('linha-de-operacao'),
      );
    }
  }

  private assertNotTransfer(tx: Transaction, message: string): void {
    if (tx.type === TransactionKind.TRANSFER) {
      throw new BadRequestException(message);
    }
  }

  private assertEditable(tx: Transaction): void {
    if (tx.status !== TransactionStatus.PENDING) {
      throw new BadRequestException(
        'Só é possível editar um lançamento ainda não pago. Se ele já foi ' +
          'pago e o valor está errado, desfaça o pagamento, corrija e pague ' +
          'de novo.',
      );
    }
  }
}
