import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Account, isCreditCard } from './entities/account.entity';
import {
  Transaction,
  TransactionKind,
  TransactionStatus,
} from '../transactions/entities/transaction.entity';
import {
  CardInvoice,
  CardInvoiceConvention,
  CardInvoiceItem,
} from './dto/card-invoice.dto';
import { closingDateOfInvoice, dueDateOfInvoice } from './utils/invoice.util';
import { AccountsService } from './accounts.service';

/**
 * Os rótulos que viajam em toda fatura. Constante, e não string montada
 * caso a caso, porque a convenção é a MESMA para todo cartão — o que
 * varia são os dias, que já saem em `closingDate` e `dueDate`.
 */
const CONVENTION: CardInvoiceConvention = {
  identifiedBy: 'A fatura é identificada pelo mês em que VENCE',
  closingRule:
    'Compra no próprio dia do fechamento entra NESTA fatura (fechamento inclusivo)',
  isNot:
    'Não é o mês em que a fatura fecha: com fechamento 25 e vencimento 5, ' +
    'a fatura de outubro fechou em 25/09',
};

interface InvoiceRow {
  competenceDate: string | Date;
}

/**
 * A fatura, derivada por agrupamento — ver o docblock de `CardInvoice`
 * para o argumento de por que não existe tabela.
 *
 * O agrupamento é por (`accountId`, `competenceDate`), e `competenceDate`
 * é o valor CONGELADO pela regra de fechamento no nascimento da linha.
 * Este service nunca reaplica a regra sobre a data da compra: se
 * reaplicasse, mudar o `closingDay` do cartão reescreveria faturas
 * passadas em silêncio.
 *
 * O pagamento entra pelo outro lado da mesma tabela: uma transferência
 * PAGA cujo destino é o cartão e cuja competência é a da fatura. O
 * vínculo é convenção de service, não garantia de banco — dito no
 * docblock de `TransactionsService.createTransfer`.
 */
@Injectable()
export class CardInvoiceService {
  constructor(
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    private readonly accounts: AccountsService,
  ) {}

  async listMonths(accountId: number, userId: number): Promise<string[]> {
    const card = await this.findCard(accountId, userId);

    const rows = await this.transactions
      .createQueryBuilder('t')
      .select('t."competenceDate"', 'competenceDate')
      .where('t."userId" = :userId', { userId })
      .andWhere(
        '(t."accountId" = :accountId OR t."destinationAccountId" = :accountId)',
        { accountId: card.id },
      )
      .andWhere('t.status != :canceled', {
        canceled: TransactionStatus.CANCELED,
      })
      .groupBy('t."competenceDate"')
      .orderBy('t."competenceDate"', 'DESC')
      .getRawMany<InvoiceRow>();

    return rows.map((row) => toIsoDate(row.competenceDate));
  }

  async getInvoice(
    accountId: number,
    userId: number,
    month: string,
  ): Promise<CardInvoice> {
    const card = await this.findCard(accountId, userId);
    const referenceMonth = normalizeMonth(month);
    const cycle = { closingDay: card.closingDay!, dueDay: card.dueDay! };

    const rows = await this.transactions.find({
      where: { userId, competenceDate: referenceMonth },
      relations: ['category'],
      order: { paidAt: 'ASC', createdAt: 'ASC' },
    });

    const relevant = rows.filter(
      (t) =>
        t.status !== TransactionStatus.CANCELED &&
        (t.accountId === card.id || t.destinationAccountId === card.id),
    );

    const purchases = sum(
      relevant.filter(
        (t) => t.type === TransactionKind.EXPENSE && t.accountId === card.id,
      ),
    );
    const refunds = sum(
      relevant.filter(
        (t) => t.type === TransactionKind.INCOME && t.accountId === card.id,
      ),
    );
    // Só PAGA: transferência PENDING é pagamento agendado, e contá-la
    // aqui diria "fatura quitada" antes de o dinheiro sair da conta.
    // Mesma regra do saldo derivado.
    const paid = sum(
      relevant.filter(
        (t) =>
          t.type === TransactionKind.TRANSFER &&
          t.destinationAccountId === card.id &&
          t.status === TransactionStatus.PAID,
      ),
    );

    const total = purchases.minus(refunds);

    const invoice = new CardInvoice();
    invoice.accountId = card.id;
    invoice.accountName = card.name;
    invoice.referenceMonth = referenceMonth;
    // O VENCIMENTO VEM DA LINHA, não da regra atual. Ele está gravado em
    // `transactions.dueDate` desde o nascimento da compra, então mudar o
    // `dueDay` do cartão depois não reescreve o vencimento de uma fatura
    // que o dono já viu — mesma garantia que o `competenceDate` dá para a
    // atribuição. Só cai na regra atual quando a fatura está vazia, que é
    // o caso da fatura futura ainda sem compra.
    invoice.dueDate = relevant[0]
      ? toIsoDate(relevant[0].dueDate)
      : dueDateOfInvoice(referenceMonth, cycle);
    invoice.closingDate = closingDateOfInvoice(referenceMonth, cycle);
    // Fechada pelo que for mais conservador dos dois: o fechamento sai da
    // regra ATUAL e pode não descrever o ciclo em que estas compras
    // caíram (ver o docblock do campo), mas o vencimento é congelado —
    // fatura vencida está fechada, com qualquer regra.
    invoice.closed =
      invoice.closingDate < today() || invoice.dueDate <= today();
    invoice.convention = CONVENTION;
    invoice.purchases = purchases;
    invoice.refunds = refunds;
    invoice.total = total;
    invoice.paid = paid;
    invoice.remaining = total.minus(paid);
    invoice.items = relevant
      .filter((t) => t.type !== TransactionKind.TRANSFER)
      .map((t) => toItem(t));

    return invoice;
  }

  private async findCard(accountId: number, userId: number): Promise<Account> {
    const account = await this.accounts.findOne(accountId, userId);
    if (!isCreditCard(account)) {
      throw new BadRequestException(
        `"${account.name}" não é um cartão de crédito: só conta do tipo ` +
          'CREDIT_CARD tem fatura. O extrato de uma conta de caixa é ' +
          'GET /transactions?accountId=.',
      );
    }
    return account;
  }
}

function toItem(tx: Transaction): CardInvoiceItem {
  const item = new CardInvoiceItem();
  item.id = tx.id;
  item.description = tx.description;
  item.type = tx.type;
  item.amount = tx.amount;
  item.purchaseDate = tx.paidAt ? tx.paidAt.toISOString().slice(0, 10) : null;
  item.categoryName = tx.categoryNameSnapshot;
  item.installmentNumber = tx.installmentNumber;
  item.installmentTotal = tx.installmentTotal;
  return item;
}

function sum(rows: Transaction[]): Decimal {
  return rows.reduce((total, t) => total.plus(t.amount), new Decimal(0));
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** A coluna é `date`; o driver devolve string ou Date conforme o caminho. */
function toIsoDate(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

function normalizeMonth(month: string): string {
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(month)) {
    throw new BadRequestException(
      'month deve estar no formato YYYY-MM ou YYYY-MM-DD',
    );
  }
  return `${month.slice(0, 7)}-01`;
}
