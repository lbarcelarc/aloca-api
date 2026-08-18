import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Goal, GoalSourceType, GoalStatus } from './entities/goal.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { PatrimonyService } from '../patrimony/patrimony.service';
import { WalletsService } from '../wallets/wallets.service';
import { CreateGoalDto } from './dto/create-goal.dto';
import { UpdateGoalDto } from './dto/update-goal.dto';
import { GoalResponseDto } from './dto/goal-response.dto';
import { calculateGoalProgress } from './utils/goal-progress.util';

@Injectable()
export class GoalsService {
  constructor(
    @InjectRepository(Goal)
    private readonly goals: Repository<Goal>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    private readonly patrimonyService: PatrimonyService,
    private readonly walletsService: WalletsService,
  ) {}

  async create(userId: string, dto: CreateGoalDto): Promise<GoalResponseDto> {
    const targetAmount = new Decimal(dto.targetAmount);
    if (targetAmount.lessThanOrEqualTo(0)) {
      throw new BadRequestException('targetAmount deve ser maior que zero');
    }

    await this.validateSource(userId, dto);

    const goal = this.goals.create({
      userId,
      name: dto.name,
      targetAmount,
      targetDate: dto.targetDate ?? null,
      sourceType: dto.sourceType,
      sourceAssetClass:
        dto.sourceType === GoalSourceType.CLASSE_ATIVO
          ? (dto.sourceAssetClass ?? null)
          : null,
      sourceCustodianId:
        dto.sourceType === GoalSourceType.CUSTODIANTE
          ? (dto.sourceCustodianId ?? null)
          : null,
      sourceWalletId:
        dto.sourceType === GoalSourceType.CARTEIRA
          ? (dto.sourceWalletId ?? null)
          : null,
      manualAmount:
        dto.sourceType === GoalSourceType.MANUAL
          ? new Decimal(dto.manualAmount as string)
          : null,
      status: GoalStatus.EM_ANDAMENTO,
      achievedAt: null,
      achievedAmount: null,
    });

    const saved = await this.goals.save(goal);
    return this.withProgress(userId, saved);
  }

  async findAll(userId: string): Promise<GoalResponseDto[]> {
    const goals = await this.goals.find({
      where: { userId },
      relations: ['sourceCustodian', 'sourceWallet'],
      order: { createdAt: 'ASC' },
    });

    // Uma consulta de patrimônio por fonte distinta, não por meta — várias
    // metas costumam apontar para a mesma fonte.
    const cache = new Map<string, Promise<Decimal>>();
    const results: GoalResponseDto[] = [];
    for (const goal of goals) {
      results.push(await this.withProgress(userId, goal, cache));
    }
    return results;
  }

  async findOne(userId: string, id: string): Promise<GoalResponseDto> {
    const goal = await this.getOwned(userId, id);
    return this.withProgress(userId, goal);
  }

  /**
   * A fonte da meta (sourceType e seus campos) é imutável: trocá-la reescreve
   * o significado do progresso já registrado, inclusive de um achievedAmount
   * já congelado numa meta ATINGIDA.
   *
   * Limitação conhecida disso: quem escolhe a fonte errada na criação não tem
   * como corrigir — precisa deletar a meta e recriar, perdendo createdAt e o
   * histórico de atingimento. Aceitável por ora (uso pessoal, poucas metas,
   * criação é um ato deliberado e raro). Se virar fricção real, o caminho não
   * é liberar o PATCH da fonte, e sim uma rota explícita de troca de fonte que
   * reseta status/achievedAt/achievedAmount — deixando claro que o progresso
   * anterior não se transfere.
   */
  async update(
    userId: string,
    id: string,
    dto: UpdateGoalDto,
  ): Promise<GoalResponseDto> {
    const goal = await this.getOwned(userId, id);

    if (dto.manualAmount !== undefined) {
      if (goal.sourceType !== GoalSourceType.MANUAL) {
        throw new BadRequestException(
          'manualAmount só pode ser alterado em meta de sourceType = MANUAL',
        );
      }
      goal.manualAmount = new Decimal(dto.manualAmount);
    }

    if (dto.name !== undefined) goal.name = dto.name;

    if (dto.targetAmount !== undefined) {
      const targetAmount = new Decimal(dto.targetAmount);
      if (targetAmount.lessThanOrEqualTo(0)) {
        throw new BadRequestException('targetAmount deve ser maior que zero');
      }
      goal.targetAmount = targetAmount;
    }

    if (dto.targetDate !== undefined) goal.targetDate = dto.targetDate;

    const saved = await this.goals.save(goal);
    return this.withProgress(userId, saved);
  }

  /**
   * Cancelamento é reversível para EM_ANDAMENTO; uma meta ATINGIDA já
   * cumpriu seu papel histórico e não é cancelada.
   */
  async cancel(userId: string, id: string): Promise<GoalResponseDto> {
    const goal = await this.getOwned(userId, id);
    if (goal.status === GoalStatus.ATINGIDA) {
      throw new BadRequestException('Meta já atingida não pode ser cancelada');
    }
    goal.status = GoalStatus.CANCELADA;
    const saved = await this.goals.save(goal);
    return this.withProgress(userId, saved);
  }

  async reopen(userId: string, id: string): Promise<GoalResponseDto> {
    const goal = await this.getOwned(userId, id);
    if (goal.status !== GoalStatus.CANCELADA) {
      throw new BadRequestException('Só uma meta cancelada pode ser reaberta');
    }
    goal.status = GoalStatus.EM_ANDAMENTO;
    const saved = await this.goals.save(goal);
    return this.withProgress(userId, saved);
  }

  async remove(userId: string, id: string): Promise<void> {
    const goal = await this.getOwned(userId, id);
    // remove(entity) em vez de delete({id}): exclusão por critério não emite
    // evento de entity e não geraria log de auditoria — e aqui o delete é
    // definitivo, então o log é a única memória do que existiu (ver
    // audit/audit.subscriber.ts).
    await this.goals.remove(goal);
  }

  private async getOwned(userId: string, id: string): Promise<Goal> {
    const goal = await this.goals.findOne({
      where: { id, userId },
      relations: ['sourceCustodian', 'sourceWallet'],
    });
    if (!goal) throw new NotFoundException('Meta não encontrada');
    return goal;
  }

  private async validateSource(
    userId: string,
    dto: CreateGoalDto,
  ): Promise<void> {
    const {
      sourceType,
      sourceAssetClass,
      sourceCustodianId,
      sourceWalletId,
      manualAmount,
    } = dto;

    const required: Record<GoalSourceType, unknown> = {
      [GoalSourceType.PATRIMONIO_TOTAL]: undefined,
      [GoalSourceType.CLASSE_ATIVO]: sourceAssetClass,
      [GoalSourceType.CUSTODIANTE]: sourceCustodianId,
      [GoalSourceType.CARTEIRA]: sourceWalletId,
      [GoalSourceType.MANUAL]: manualAmount,
    };
    const fieldNames: Record<GoalSourceType, string> = {
      [GoalSourceType.PATRIMONIO_TOTAL]: '',
      [GoalSourceType.CLASSE_ATIVO]: 'sourceAssetClass',
      [GoalSourceType.CUSTODIANTE]: 'sourceCustodianId',
      [GoalSourceType.CARTEIRA]: 'sourceWalletId',
      [GoalSourceType.MANUAL]: 'manualAmount',
    };

    if (
      sourceType !== GoalSourceType.PATRIMONIO_TOTAL &&
      required[sourceType] === undefined
    ) {
      throw new BadRequestException(
        `${fieldNames[sourceType]} é obrigatório quando sourceType = ${sourceType}`,
      );
    }

    const extras = (
      [
        [GoalSourceType.CLASSE_ATIVO, sourceAssetClass, 'sourceAssetClass'],
        [GoalSourceType.CUSTODIANTE, sourceCustodianId, 'sourceCustodianId'],
        [GoalSourceType.CARTEIRA, sourceWalletId, 'sourceWalletId'],
        [GoalSourceType.MANUAL, manualAmount, 'manualAmount'],
      ] as const
    ).filter(([type, value]) => value !== undefined && type !== sourceType);

    if (extras.length > 0) {
      throw new BadRequestException(
        `${extras.map(([, , name]) => name).join(', ')} não se aplica a sourceType = ${sourceType}`,
      );
    }

    if (sourceType === GoalSourceType.CUSTODIANTE) {
      const custodian = await this.custodians.findOne({
        where: { id: sourceCustodianId, userId },
      });
      if (!custodian) {
        throw new NotFoundException('Corretora/custodiante não encontrada');
      }
    }

    if (sourceType === GoalSourceType.CARTEIRA) {
      // findOne já lança NotFoundException se a carteira não for do usuário.
      await this.walletsService.findOne(userId, sourceWalletId as string);
    }
  }

  /** Lê o valor acumulado da fonte da meta. Não é chamado para meta ATINGIDA. */
  private resolveCurrentAmount(
    userId: string,
    goal: Goal,
    cache?: Map<string, Promise<Decimal>>,
  ): Promise<Decimal> {
    const key = `${goal.sourceType}:${goal.sourceAssetClass ?? goal.sourceCustodianId ?? goal.sourceWalletId ?? ''}`;

    const compute = (): Promise<Decimal> => {
      switch (goal.sourceType) {
        case GoalSourceType.PATRIMONIO_TOTAL:
          return this.patrimonyService.getCurrentTotal(userId);
        case GoalSourceType.CUSTODIANTE:
          return this.patrimonyService.getTotalByCustodian(
            userId,
            goal.sourceCustodianId as string,
          );
        case GoalSourceType.CARTEIRA:
          return this.patrimonyService.getTotalByWallet(
            userId,
            goal.sourceWalletId as string,
          );
        case GoalSourceType.CLASSE_ATIVO:
          return this.patrimonyService
            .getCompositionByClass(userId)
            .then((composition) => {
              const entry = composition.find(
                (c) => c.assetClass === goal.sourceAssetClass,
              );
              return new Decimal(entry?.value ?? 0);
            });
        case GoalSourceType.MANUAL:
          return Promise.resolve(goal.manualAmount ?? new Decimal(0));
      }
    };

    // MANUAL é por-meta (vem da própria linha), então não entra no cache.
    if (!cache || goal.sourceType === GoalSourceType.MANUAL) return compute();

    const cached = cache.get(key) ?? compute();
    cache.set(key, cached);
    return cached;
  }

  /**
   * Monta a resposta com progresso e promove EM_ANDAMENTO -> ATINGIDA na
   * primeira leitura em que o alvo foi alcançado, congelando achievedAt e
   * achievedAmount. A partir daí a fonte não é mais consultada: oscilação
   * posterior do patrimônio não "desatinge" a meta.
   */
  private async withProgress(
    userId: string,
    goal: Goal,
    cache?: Map<string, Promise<Decimal>>,
  ): Promise<GoalResponseDto> {
    let current: Decimal;
    let achieved = goal.status === GoalStatus.ATINGIDA;

    if (achieved) {
      current = goal.achievedAmount ?? goal.targetAmount;
    } else {
      current = await this.resolveCurrentAmount(userId, goal, cache);

      if (
        goal.status === GoalStatus.EM_ANDAMENTO &&
        current.greaterThanOrEqualTo(goal.targetAmount)
      ) {
        // Este save acontece dentro de uma LEITURA, e é por isso que um
        // GET de meta pode gerar linha de auditoria com action UPDATE
        // (status, achievedAt, achievedAmount). Não é bug: a promoção é
        // mudança de estado real, disparada pela leitura da fonte, e é
        // justamente o tipo de evento que se quer conseguir explicar depois
        // ("quando e com quanto essa meta foi atingida").
        goal.status = GoalStatus.ATINGIDA;
        goal.achievedAt = new Date();
        goal.achievedAmount = current;
        await this.goals.save(goal);
        achieved = true;
      }
    }

    const today = new Date().toISOString().slice(0, 10);
    const progress = calculateGoalProgress({
      currentAmount: current,
      targetAmount: goal.targetAmount,
      targetDate: goal.targetDate,
      today,
      achieved,
    });

    return {
      id: goal.id,
      name: goal.name,
      targetAmount: goal.targetAmount.toFixed(2),
      targetDate: goal.targetDate,
      source: {
        type: goal.sourceType,
        assetClass: goal.sourceAssetClass,
        custodianId: goal.sourceCustodianId,
        custodianName: goal.sourceCustodian?.name ?? null,
        walletId: goal.sourceWalletId,
        walletName: goal.sourceWallet?.name ?? null,
      },
      status: goal.status,
      achievedAt: goal.achievedAt,
      progress,
      createdAt: goal.createdAt,
      updatedAt: goal.updatedAt,
    };
  }
}
