import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { concordar, contar, dinheiroBr } from '../common/text/pt-br';
import { IsNull, Not, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Account, AccountType, isCreditCard } from './entities/account.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import { AccountBalanceService } from './account-balance.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { AccountUpdateResult } from './dto/account-update-result.dto';
import { conflict, semCampo } from '../common/http/conflict';

@Injectable()
export class AccountsService {
  constructor(
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    private readonly balances: AccountBalanceService,
  ) {}

  /**
   * NÃO existe semeadura de conta no cadastro, ao contrário das categorias.
   *
   * A diferença é o que cada uma exigiria inventar: categoria semeada é
   * palpite sobre taxonomia, e um palpite razoável poupa a pessoa de
   * montar a própria lista antes da primeira despesa. Conta semeada seria
   * palpite sobre DINHEIRO — nasceria com saldo zero e data de hoje, e o
   * número herói da tela Início mostraria R$ 0,00 com cara de verdade.
   * Preferir a tela vazia é preferir a pergunta ao número falso.
   *
   * Consequência conhecida: usuário recém-cadastrado tem `GET /accounts`
   * vazio e não consegue lançar nada até criar a primeira conta. É estado
   * de onboarding, não estado quebrado.
   */
  async create(userId: number, dto: CreateAccountDto): Promise<Account> {
    await this.assertNameAvailable(userId, dto.name);
    this.assertCardShape(dto.type, dto.closingDay, dto.dueDay, dto.creditLimit);

    const account = this.accounts.create({
      userId,
      name: dto.name,
      type: dto.type,
      initialBalance: new Decimal(dto.initialBalance),
      initialDate: dto.initialDate,
      closingDay: dto.closingDay ?? null,
      dueDay: dto.dueDay ?? null,
      creditLimit:
        dto.creditLimit == null ? null : new Decimal(dto.creditLimit),
    });
    return this.accounts.save(account);
  }

  findAll(userId: number, includeArchived = false): Promise<Account[]> {
    return this.accounts.find({
      where: includeArchived ? { userId } : { userId, archivedAt: IsNull() },
      order: { name: 'ASC' },
    });
  }

  async findOne(id: number, userId: number): Promise<Account> {
    const account = await this.accounts.findOne({ where: { id, userId } });
    if (!account) throw new NotFoundException('Conta não encontrada');
    return account;
  }

  /**
   * `name` e `type` mudam sempre. `initialBalance` e `initialDate` só
   * enquanto a conta não tiver NENHUM lançamento.
   *
   * A restrição é o que dá dente à regra registrada em
   * `Account.initialDate`: com histórico, reescrever o ponto de partida
   * move o saldo inteiro em silêncio, e é indistinguível de corrigir um
   * erro de digitação. Sem lançamento não há saldo derivado para deslocar,
   * então corrigir o cadastro recém-feito é seguro; com lançamento, a
   * correção certa é um lançamento de ajuste, que fica visível na lista.
   */
  async update(
    id: number,
    userId: number,
    dto: UpdateAccountDto,
  ): Promise<AccountUpdateResult> {
    const account = await this.findOne(id, userId);

    if (dto.name !== undefined && dto.name !== account.name) {
      await this.assertNameAvailable(userId, dto.name, id);
      account.name = dto.name;
    }
    if (dto.type !== undefined) account.type = dto.type;

    const previousClosingDay = account.closingDay;
    const previousDueDay = account.dueDay;
    if (dto.closingDay !== undefined) account.closingDay = dto.closingDay;
    if (dto.dueDay !== undefined) account.dueDay = dto.dueDay;
    // ⚠️ O LIMITE É SEMPRE EDITÁVEL, ao contrário do saldo inicial logo
    // abaixo. E a diferença é o que cada um faz: reescrever o ponto de
    // partida desloca o saldo inteiro em silêncio, enquanto o limite não
    // entra em cálculo nenhum — ele muda no mundo (o emissor sobe, o dono
    // pede aumento), e travá-lo depois do primeiro lançamento deixaria a
    // barra permanentemente errada sem saída.
    //
    // `null` é significativo aqui, na convenção do `PATCH /operations/:id`:
    // é LIMPAR o limite, e ausente é "não mexe". Sem a distinção não haveria
    // como desfazer um limite cadastrado por engano.
    if (dto.creditLimit !== undefined) {
      account.creditLimit =
        dto.creditLimit === null ? null : new Decimal(dto.creditLimit);
    }
    this.assertCardShape(
      account.type,
      account.closingDay,
      account.dueDay,
      account.creditLimit == null ? null : account.creditLimit.toFixed(2),
    );

    const changesOpening =
      dto.initialBalance !== undefined || dto.initialDate !== undefined;
    if (changesOpening) {
      const transactionCount = await this.countMovements(userId, id);
      if (transactionCount > 0) {
        // Dos dois campos que o bloqueio cobre, aponta o que o cliente
        // mandou: marcar `initialBalance` quando ele só mexeu na data poria
        // o erro sobre um input que ele nem tocou.
        throw conflict(
          `"${account.name}" já tem ${contar(transactionCount, 'lançamento', 'lançamentos')}: ` +
            'o saldo inicial e a data dele não podem mais ser reescritos, ' +
            'porque isso deslocaria o saldo atual inteiro sem deixar ' +
            'rastro. Para corrigir uma diferença, lance um ajuste ' +
            'explícito na conta.',
          dto.initialBalance !== undefined ? 'initialBalance' : 'initialDate',
        );
      }
      if (dto.initialBalance !== undefined) {
        account.initialBalance = new Decimal(dto.initialBalance);
      }
      if (dto.initialDate !== undefined) {
        account.initialDate = dto.initialDate;
      }
    }

    const changesClosingRule =
      account.closingDay !== previousClosingDay ||
      account.dueDay !== previousDueDay;

    const saved = await this.accounts.save(account);
    if (!changesClosingRule) return saved;

    return Object.assign(saved, {
      closingRuleChangeWarning: await this.buildClosingRuleWarning(
        userId,
        saved,
        previousClosingDay,
        previousDueDay,
      ),
    });
  }

  /**
   * O aviso da mudança da regra de fechamento.
   *
   * Existe porque este é o ponto em que o usuário se engana: muda o dia
   * do fechamento esperando que as faturas antigas se reorganizem, e o
   * silêncio pareceria confirmação de que reorganizaram. Nada se move — a
   * atribuição de fatura é congelada em `competenceDate` no nascimento da
   * linha (ver o docblock de `Account.closingDay`) —, e o certo é a
   * resposta dizer o que fez E o que não fez, no formato do
   * `staleMonthsWarning` do snapshot mensal.
   *
   * A contagem entra na frase de propósito: "8 lançamentos continuam nas
   * faturas em que já estavam" é verificável na tela; "o passado não
   * muda" é uma promessa que o usuário não tem como conferir.
   */
  private async buildClosingRuleWarning(
    userId: number,
    account: Account,
    previousClosingDay: number | null,
    previousDueDay: number | null,
  ): Promise<string> {
    const partes: string[] = [];
    if (account.closingDay !== previousClosingDay) {
      partes.push(
        `fechamento ${previousClosingDay ?? '—'} -> ${account.closingDay ?? '—'}`,
      );
    }
    if (account.dueDay !== previousDueDay) {
      partes.push(
        `vencimento ${previousDueDay ?? '—'} -> ${account.dueDay ?? '—'}`,
      );
    }

    const movements = await this.countMovements(userId, account.id);
    const passado =
      movements === 0
        ? 'Não há lançamento nenhum neste cartão, então não havia fatura a preservar.'
        : `${concordar(movements, 'O lançamento que já existe', `Os ${movements} lançamentos que já existem`)} ` +
          `${concordar(movements, 'NÃO foi reatribuído', 'NÃO foram reatribuídos')}: ` +
          `${concordar(movements, 'ele continua', 'cada um continua')} na fatura em ` +
          'que nasceu, inclusive os da fatura ainda aberta. Faturas já ' +
          'vistas e pagas não mudam de valor.';

    return (
      `Regra alterada (${partes.join(', ')}) e ela vale só das PRÓXIMAS ` +
      `compras em diante. ${passado} Se a intenção era corrigir uma compra ` +
      'que caiu na fatura errada, o caminho é a compra, não o cartão: ' +
      'desfaça o pagamento dela, exclua e lance de novo com a data certa.'
    );
  }

  /**
   * A forma do cartão, checada nos dois sentidos: `CREDIT_CARD` exige os
   * dois dias, e qualquer outro tipo os RECUSA. Recusar importa tanto
   * quanto exigir — uma conta corrente com `closingDay` gravado seria um
   * campo mentindo que aquela conta tem fatura, e o CHECK
   * `chk_accounts_credit_card_shape` recusaria no banco de qualquer forma:
   * melhor um 400 explicando que um 500 traduzido.
   */
  private assertCardShape(
    type: AccountType,
    closingDay: number | null | undefined,
    dueDay: number | null | undefined,
    creditLimit?: string | null,
  ): void {
    if (isCreditCard({ type })) {
      if (closingDay == null || dueDay == null) {
        throw new BadRequestException(
          'Cartão de crédito exige o dia de fechamento e o de vencimento: ' +
            'sem os dois não há como dizer em qual fatura uma compra cai, e ' +
            'a compra não teria onde nascer.',
        );
      }
      // O limite é OPCIONAL e continua opcional: ausente e nulo são o mesmo
      // estado, e nenhum dos dois é pendência. O que se recusa é o ZERO, e
      // com a frase que explica — "sem limite" e "não cabe nada" são
      // respostas diferentes, e deixar zero passar apagaria a diferença.
      if (
        creditLimit != null &&
        new Decimal(creditLimit).lessThanOrEqualTo(0)
      ) {
        throw new BadRequestException(
          'O limite do cartão precisa ser maior que zero. Para dizer que ' +
            'não há limite cadastrado, deixe o campo em branco — zero ' +
            'significaria que não cabe mais nada neste cartão.',
        );
      }
      return;
    }

    if (closingDay != null || dueDay != null) {
      throw new BadRequestException(
        'Dia de fechamento e de vencimento só existem em cartão de ' +
          'crédito: conta de caixa não tem fatura.',
      );
    }

    if (creditLimit != null) {
      throw new BadRequestException(
        'Limite só existe em cartão de crédito. O que uma conta corrente ' +
          'tem é cheque especial, e ele já cabe no saldo inicial negativo.',
      );
    }
  }

  /**
   * Recusa conta com saldo diferente de zero.
   *
   * Conta arquivada sai do consolidado (`GET /accounts/summary`), então
   * arquivar uma conta com dinheiro dentro faria o número herói encolher
   * sem que nada tivesse sido gasto — dinheiro sumindo em silêncio, que é
   * o erro que este projeto foi construído para não cometer. Mesmo
   * espírito do "apagar carteira com conteúdo é recusado, nunca move
   * patrimônio silenciosamente", da época das carteiras.
   *
   * A regra só passou a ter saída com a transferência entre contas: antes
   * dela não havia como esvaziar uma conta, e recusar seria prender o
   * usuário. Agora a mensagem tem para onde apontar.
   *
   * Saldo NEGATIVO também recusa, e de propósito: conta no vermelho tem
   * dívida pendente, e escondê-la do consolidado deixaria o total
   * otimista.
   */
  async archive(id: number, userId: number): Promise<Account> {
    const account = await this.findOne(id, userId);
    if (account.archivedAt) {
      return account; // idempotente, como em categorias
    }

    const balance = await this.balances.getBalance(id, userId);
    if (!balance.currentBalance.isZero()) {
      // A regra é a mesma nos dois casos (saldo diferente de zero não
      // pode sair do consolidado em silêncio), mas a SAÍDA não é:
      // "transfira o saldo" não é o que se faz com um cartão devendo, e
      // uma mensagem que manda fazer o que não se faz é pior que
      // mensagem nenhuma.
      const saida = isCreditCard(account)
        ? 'Pague a fatura em aberto antes de arquivar: registre uma ' +
          'transferência da conta bancária para este cartão.'
        : 'Transfira o saldo para outra conta antes de arquivar.';
      const oQueE = isCreditCard(account)
        ? 'dívida de fatura em aberto'
        : 'saldo';

      throw conflict(
        `"${account.name}" tem ${oQueE} de ` +
          `R$ ${dinheiroBr(balance.currentBalance)} e não pode ser arquivada — ` +
          'conta arquivada sai do saldo consolidado, e o valor sumiria do ' +
          `total sem ter sido gasto nem pago. ${saida}`,
        semCampo('conta-com-saldo'),
      );
    }

    account.archivedAt = new Date();
    return this.accounts.save(account);
  }

  /**
   * Nunca falha por colisão de nome: o nome ficou reservado o tempo todo,
   * porque `archivedAt` está fora da unique — ver o docblock da entity.
   */
  async unarchive(id: number, userId: number): Promise<Account> {
    const account = await this.findOne(id, userId);
    if (!account.archivedAt) {
      return account;
    }
    account.archivedAt = null;
    return this.accounts.save(account);
  }

  /**
   * Exclusão só de conta SEM lançamento. Com histórico, 409 sugerindo o
   * arquivamento — mesma saída de categorias, e aqui a razão é mais forte:
   * `transactions.accountId` é NOT NULL, então não existe o equivalente ao
   * `SET NULL` que deixa a transação órfã mas viva. Apagar a conta seria
   * apagar o histórico dela ou deixar linha apontando para o nada.
   *
   * O predicado é de EXISTÊNCIA, sem filtro de status: cancelado conta
   * como histórico, e uma regra que olhasse status precisaria ser
   * revisitada a cada status novo.
   */
  async remove(id: number, userId: number): Promise<void> {
    const account = await this.findOne(id, userId);

    const transactionCount = await this.countMovements(userId, id);
    if (transactionCount > 0) {
      throw conflict(
        `"${account.name}" tem ${contar(transactionCount, 'lançamento', 'lançamentos')} ` +
          'e não pode ser excluída — o histórico ficaria sem conta. Arquive-a: ela ' +
          'some da seleção de lançamentos novos e continua valendo no que ' +
          'já foi lançado.',
        semCampo('tem-historico'),
      );
    }

    // softRemove(entity), nunca softDelete({id}): a exclusão pela entity
    // carregada passa pela validação e pelos hooks de entidade do TypeORM.
    await this.accounts.softRemove(account);
  }

  /**
   * Conta os lançamentos que TOCAM a conta, nos dois lados.
   *
   * `accountId` sozinho não basta desde as transferências: uma
   * transferência RECEBIDA tem a conta em `destinationAccountId`, e uma
   * venda de ativo creditada nela tem `accountId` nulo. Contar só a
   * origem deixaria excluir uma conta que é destino de transferência — a
   * linha sobreviveria apontando para uma conta que o TypeORM não devolve
   * mais, e o saldo de quem transferiu ficaria com uma perna no vazio.
   */
  private countMovements(userId: number, accountId: number): Promise<number> {
    return this.transactions
      .createQueryBuilder('t')
      .where('t."userId" = :userId', { userId })
      .andWhere(
        '(t."accountId" = :accountId OR t."destinationAccountId" = :accountId)',
        { accountId },
      )
      .getCount();
  }

  /**
   * Checagem explícita antes da unique, como em categorias, porque a
   * MENSAGEM depende do estado da conflitante: se a que ocupa o nome está
   * arquivada, o caminho certo é desarquivar. O `UniqueViolationFilter`
   * global segue como rede para duas requisições simultâneas.
   */
  private async assertNameAvailable(
    userId: number,
    name: string,
    ignoreId?: number,
  ): Promise<void> {
    const existing = await this.accounts.findOne({
      where: { userId, name, ...(ignoreId ? { id: Not(ignoreId) } : {}) },
    });
    if (!existing) return;

    if (existing.archivedAt) {
      throw conflict(
        `Já existe uma conta arquivada chamada "${name}". Desarquive-a em ` +
          'vez de criar outra.',
        'name',
      );
    }
    throw conflict('Já existe uma conta com esse nome', 'name');
  }
}
