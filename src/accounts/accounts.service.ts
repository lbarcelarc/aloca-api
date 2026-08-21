import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Account } from './entities/account.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import { AccountBalanceService } from './account-balance.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';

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
  async create(userId: string, dto: CreateAccountDto): Promise<Account> {
    await this.assertNameAvailable(userId, dto.name);

    const account = this.accounts.create({
      userId,
      name: dto.name,
      type: dto.type,
      initialBalance: new Decimal(dto.initialBalance),
      initialDate: dto.initialDate,
    });
    return this.accounts.save(account);
  }

  findAll(userId: string, includeArchived = false): Promise<Account[]> {
    return this.accounts.find({
      where: includeArchived ? { userId } : { userId, archivedAt: IsNull() },
      order: { name: 'ASC' },
    });
  }

  async findOne(id: string, userId: string): Promise<Account> {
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
    id: string,
    userId: string,
    dto: UpdateAccountDto,
  ): Promise<Account> {
    const account = await this.findOne(id, userId);

    if (dto.name !== undefined && dto.name !== account.name) {
      await this.assertNameAvailable(userId, dto.name, id);
      account.name = dto.name;
    }
    if (dto.type !== undefined) account.type = dto.type;

    const changesOpening =
      dto.initialBalance !== undefined || dto.initialDate !== undefined;
    if (changesOpening) {
      const transactionCount = await this.countMovements(userId, id);
      if (transactionCount > 0) {
        throw new ConflictException(
          `"${account.name}" já tem ${transactionCount} lançamento(s): o ` +
            'saldo inicial e a data dele não podem mais ser reescritos, ' +
            'porque isso deslocaria o saldo atual inteiro sem deixar ' +
            'rastro. Para corrigir uma diferença, lance um ajuste ' +
            'explícito na conta.',
        );
      }
      if (dto.initialBalance !== undefined) {
        account.initialBalance = new Decimal(dto.initialBalance);
      }
      if (dto.initialDate !== undefined) {
        account.initialDate = dto.initialDate;
      }
    }

    return this.accounts.save(account);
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
  async archive(id: string, userId: string): Promise<Account> {
    const account = await this.findOne(id, userId);
    if (account.archivedAt) {
      return account; // idempotente, como em categorias
    }

    const balance = await this.balances.getBalance(id, userId);
    if (!balance.currentBalance.isZero()) {
      throw new ConflictException(
        `"${account.name}" tem saldo de ${balance.currentBalance.toFixed(2)} ` +
          'e não pode ser arquivada — conta arquivada sai do saldo ' +
          'consolidado, e o dinheiro sumiria do total sem ter sido gasto. ' +
          'Transfira o saldo para outra conta antes de arquivar.',
      );
    }

    account.archivedAt = new Date();
    return this.accounts.save(account);
  }

  /**
   * Nunca falha por colisão de nome: o nome ficou reservado o tempo todo,
   * porque `archivedAt` está fora da unique — ver o docblock da entity.
   */
  async unarchive(id: string, userId: string): Promise<Account> {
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
  async remove(id: string, userId: string): Promise<void> {
    const account = await this.findOne(id, userId);

    const transactionCount = await this.countMovements(userId, id);
    if (transactionCount > 0) {
      throw new ConflictException(
        `"${account.name}" tem ${transactionCount} lançamento(s) e não pode ` +
          'ser excluída — o histórico ficaria sem conta. Arquive-a: ela ' +
          'some da seleção de lançamentos novos e continua valendo no que ' +
          'já foi lançado.',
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
  private countMovements(userId: string, accountId: string): Promise<number> {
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
    userId: string,
    name: string,
    ignoreId?: string,
  ): Promise<void> {
    const existing = await this.accounts.findOne({
      where: { userId, name, ...(ignoreId ? { id: Not(ignoreId) } : {}) },
    });
    if (!existing) return;

    if (existing.archivedAt) {
      throw new ConflictException(
        `Já existe uma conta arquivada chamada "${name}". Desarquive-a em ` +
          'vez de criar outra.',
      );
    }
    throw new ConflictException('Já existe uma conta com esse nome');
  }
}
