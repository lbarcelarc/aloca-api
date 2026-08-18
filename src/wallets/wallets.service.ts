import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Wallet } from './entities/wallet.entity';
import { PositionWalletAssignment } from './entities/position-wallet-assignment.entity';
import {
  FixedIncomeApplication,
  FixedIncomeStatus,
} from '../fixed-income/entities/fixed-income-application.entity';
import { CreateWalletDto } from './dto/create-wallet.dto';
import { UpdateWalletDto } from './dto/update-wallet.dto';
import { TransferPositionDto } from './dto/transfer-position.dto';
import { PatrimonyService } from '../patrimony/patrimony.service';

export const DEFAULT_WALLET_NAME = 'Principal';

@Injectable()
export class WalletsService {
  constructor(
    @InjectRepository(Wallet)
    private readonly wallets: Repository<Wallet>,
    @InjectRepository(PositionWalletAssignment)
    private readonly assignments: Repository<PositionWalletAssignment>,
    @InjectRepository(FixedIncomeApplication)
    private readonly fixedIncomeApplications: Repository<FixedIncomeApplication>,
    /**
     * Dependência simples, sem `forwardRef`: Patrimony não conhece este
     * service. Ele lê a tabela de atribuições direto e aplica a lente de
     * carteira sobre posições já calculadas (wallet-lens.util.ts), o que
     * mantém o grafo Wallets → Patrimony → Portfolio acíclico.
     */
    private readonly patrimonyService: PatrimonyService,
  ) {}

  /**
   * Criada junto com o usuário, na mesma transação do cadastro: com
   * walletId obrigatório em toda aplicação de renda fixa e em toda
   * atribuição de posição, um usuário sem carteira não conseguiria
   * registrar nada.
   */
  async createDefault(
    userId: string,
    manager?: EntityManager,
  ): Promise<Wallet> {
    const repo = manager ? manager.getRepository(Wallet) : this.wallets;
    const wallet = repo.create({
      userId,
      name: DEFAULT_WALLET_NAME,
      isDefault: true,
    });
    return repo.save(wallet);
  }

  async create(userId: string, dto: CreateWalletDto): Promise<Wallet> {
    await this.assertNameAvailable(userId, dto.name);
    const wallet = this.wallets.create({
      userId,
      name: dto.name,
      isDefault: false,
    });
    return this.wallets.save(wallet);
  }

  /**
   * `includeTotals` é opcional de propósito. Sem ele, isto é um SELECT numa
   * tabela pequena; com ele, cada chamada replaya o ledger inteiro para
   * reconstruir as posições. Boa parte dos consumidores quer só os nomes das
   * carteiras (seletor de carteira no cadastro de renda fixa, lista de
   * destino da transferência) e não deve pagar por esse sweep.
   *
   * Quando pedido, carteira sem conteúdo vem com `0.00`, não com o campo
   * ausente: o front distingue "carteira vazia" de "total não pedido".
   */
  async findAll(userId: string, includeTotals = false): Promise<Wallet[]> {
    const wallets = await this.wallets.find({
      where: { userId },
      order: { isDefault: 'DESC', createdAt: 'ASC' },
    });

    if (!includeTotals) return wallets;

    const totals = await this.patrimonyService.getTotalsByWallet(userId);
    for (const wallet of wallets) {
      wallet.totalValue = totals.get(wallet.id) ?? new Decimal(0);
    }
    return wallets;
  }

  async findOne(userId: string, id: string): Promise<Wallet> {
    const wallet = await this.wallets.findOne({ where: { id, userId } });
    if (!wallet) throw new NotFoundException('Carteira não encontrada');
    return wallet;
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateWalletDto,
  ): Promise<Wallet> {
    const wallet = await this.findOne(userId, id);
    if (dto.name !== wallet.name) {
      await this.assertNameAvailable(userId, dto.name);
    }
    wallet.name = dto.name;
    return this.wallets.save(wallet);
  }

  /**
   * Apagar carteira nunca move patrimônio silenciosamente: se há posição ou
   * aplicação apontando para ela, a remoção é recusada com instrução do que
   * fazer antes (transferir).
   */
  async remove(userId: string, id: string): Promise<void> {
    const wallet = await this.findOne(userId, id);

    if (wallet.isDefault) {
      throw new BadRequestException(
        'A carteira Principal não pode ser removida',
      );
    }

    const [positionCount, applicationCount] = await Promise.all([
      this.assignments.count({ where: { userId, walletId: id } }),
      this.fixedIncomeApplications.count({
        where: { userId, walletId: id, status: FixedIncomeStatus.ATIVA },
      }),
    ]);

    if (positionCount > 0 || applicationCount > 0) {
      const partes: string[] = [];
      if (positionCount > 0) {
        partes.push(`${positionCount} posição(ões) atribuída(s)`);
      }
      if (applicationCount > 0) {
        partes.push(
          `${applicationCount} aplicação(ões) de renda fixa ativa(s)`,
        );
      }
      throw new ConflictException(
        `Carteira "${wallet.name}" ainda tem ${partes.join(' e ')}. ` +
          'Transfira o conteúdo para outra carteira antes de removê-la ' +
          '(POST /wallets/transfer-position para posições; ' +
          'POST /fixed-income/applications/{id}/transfer-wallet para ' +
          'aplicações de renda fixa).',
      );
    }

    await this.wallets.softDelete({ id, userId });
  }

  async getDefault(userId: string): Promise<Wallet> {
    const wallet = await this.wallets.findOne({
      where: { userId, isDefault: true },
    });
    if (!wallet) {
      throw new NotFoundException(
        'Usuário sem carteira Principal — cadastro inconsistente',
      );
    }
    return wallet;
  }

  /** Atribuição existente do par, ou null se a posição ainda não tem carteira. */
  findAssignment(
    userId: string,
    assetId: string,
    custodianId: string,
  ): Promise<PositionWalletAssignment | null> {
    return this.assignments.findOne({
      where: { userId, assetId, custodianId },
    });
  }

  listAssignments(
    userId: string,
    walletId?: string,
  ): Promise<PositionWalletAssignment[]> {
    return this.assignments.find({
      where: walletId ? { userId, walletId } : { userId },
    });
  }

  /**
   * Garante que o par (assetId, custodianId) tenha carteira, usada ao
   * registrar uma operação. Se o par já tem carteira, ela manda: informar
   * outra é recusado, porque mudar de carteira é transferência explícita,
   * nunca efeito colateral de lançar uma operação.
   */
  async ensureAssignment(
    userId: string,
    assetId: string,
    custodianId: string,
    requestedWalletId?: string,
  ): Promise<PositionWalletAssignment> {
    const existing = await this.findAssignment(userId, assetId, custodianId);

    if (existing) {
      if (requestedWalletId && requestedWalletId !== existing.walletId) {
        const current = await this.findOne(userId, existing.walletId);
        throw new ConflictException(
          `Essa posição já pertence à carteira "${current.name}". Uma posição ` +
            '(ativo + custodiante) pertence a exatamente uma carteira — use ' +
            'POST /wallets/transfer-position para movê-la.',
        );
      }
      return existing;
    }

    const wallet = requestedWalletId
      ? await this.findOne(userId, requestedWalletId)
      : await this.getDefault(userId);

    const assignment = this.assignments.create({
      userId,
      assetId,
      custodianId,
      walletId: wallet.id,
    });
    return this.assignments.save(assignment);
  }

  /**
   * Troca a carteira de uma posição inteira. É alteração de rótulo: uma
   * linha atualizada, nenhuma operação criada, nenhum efeito em quantidade,
   * preço médio ou apuração fiscal.
   */
  async transferPosition(
    userId: string,
    dto: TransferPositionDto,
  ): Promise<PositionWalletAssignment> {
    const target = await this.findOne(userId, dto.targetWalletId);
    const assignment = await this.findAssignment(
      userId,
      dto.assetId,
      dto.custodianId,
    );

    if (!assignment) {
      throw new NotFoundException(
        'Essa posição não tem carteira atribuída — registre uma operação ' +
          'para ela antes de transferir.',
      );
    }

    assignment.walletId = target.id;
    return this.assignments.save(assignment);
  }

  private async assertNameAvailable(
    userId: string,
    name: string,
  ): Promise<void> {
    const existing = await this.wallets.findOne({ where: { userId, name } });
    if (existing) {
      throw new ConflictException(`Já existe uma carteira chamada "${name}"`);
    }
  }
}
