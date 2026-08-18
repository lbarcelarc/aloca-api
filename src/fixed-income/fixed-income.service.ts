import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Custodian } from '../custodians/entities/custodian.entity';
import {
  FixedIncomeApplication,
  FixedIncomeStatus,
} from './entities/fixed-income-application.entity';
import { WalletsService } from '../wallets/wallets.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { RedeemApplicationDto } from './dto/redeem-application.dto';
import {
  calculateRedemption,
  RedemptionResult,
} from './utils/redemption-calculator.util';
import { daysElapsed } from './utils/days-elapsed.util';

@Injectable()
export class FixedIncomeService {
  constructor(
    @InjectRepository(FixedIncomeApplication)
    private readonly applications: Repository<FixedIncomeApplication>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    private readonly walletsService: WalletsService,
  ) {}

  async create(
    userId: string,
    dto: CreateApplicationDto,
  ): Promise<FixedIncomeApplication> {
    const custodian = await this.custodians.findOne({
      where: { id: dto.custodianId, userId },
    });
    if (!custodian) {
      throw new NotFoundException('Corretora/custodiante não encontrada');
    }

    // Carteira é rótulo organizacional da aplicação; não entra em nenhum
    // cálculo de resgate, IOF ou IR — ver o docblock de Wallet.
    const wallet = dto.walletId
      ? await this.walletsService.findOne(userId, dto.walletId)
      : await this.walletsService.getDefault(userId);

    const application = this.applications.create({
      userId,
      custodianId: dto.custodianId,
      walletId: wallet.id,
      paperType: dto.paperType,
      indexType: dto.indexType,
      contractedRate: new Decimal(dto.contractedRate),
      principal: new Decimal(dto.principal),
      applicationDate: dto.applicationDate,
      status: FixedIncomeStatus.ATIVA,
    });

    return this.applications.save(application);
  }

  findAll(userId: string): Promise<FixedIncomeApplication[]> {
    return this.applications.find({
      where: { userId },
      order: { applicationDate: 'DESC' },
    });
  }

  async findOne(id: string, userId: string): Promise<FixedIncomeApplication> {
    const application = await this.applications.findOne({
      where: { id, userId },
    });
    if (!application) {
      throw new NotFoundException('Aplicação não encontrada');
    }
    return application;
  }

  async simulateRedemption(
    id: string,
    userId: string,
    dto: RedeemApplicationDto,
  ): Promise<RedemptionResult> {
    const application = await this.findOne(id, userId);
    this.assertRedeemableDate(application, dto.redemptionDate);

    return calculateRedemption({
      paperType: application.paperType,
      principal: application.principal,
      contractedRate: application.contractedRate,
      applicationDate: application.applicationDate,
      redemptionDate: dto.redemptionDate,
    });
  }

  async redeem(
    id: string,
    userId: string,
    dto: RedeemApplicationDto,
  ): Promise<FixedIncomeApplication> {
    const application = await this.findOne(id, userId);

    if (application.status === FixedIncomeStatus.RESGATADA) {
      throw new BadRequestException('Esta aplicação já foi resgatada');
    }
    this.assertRedeemableDate(application, dto.redemptionDate);

    const result = calculateRedemption({
      paperType: application.paperType,
      principal: application.principal,
      contractedRate: application.contractedRate,
      applicationDate: application.applicationDate,
      redemptionDate: dto.redemptionDate,
    });

    application.status = FixedIncomeStatus.RESGATADA;
    application.redemptionDate = dto.redemptionDate;
    application.grossRedemptionValue = result.grossValue;
    application.iofWithheld = result.iofWithheld;
    application.irWithheld = result.irWithheld;
    application.netRedemptionValue = result.netValue;

    return this.applications.save(application);
  }

  async remove(id: string, userId: string): Promise<void> {
    const application = await this.findOne(id, userId);
    if (application.status === FixedIncomeStatus.RESGATADA) {
      throw new BadRequestException(
        'Não é possível excluir uma aplicação já resgatada',
      );
    }
    // softRemove(entity) em vez de softDelete({id}): exclusão por critério não
    // emite evento de entity e não geraria log de auditoria (ver
    // audit/audit.subscriber.ts).
    await this.applications.softRemove(application);
  }

  private assertRedeemableDate(
    application: FixedIncomeApplication,
    redemptionDate: string,
  ): void {
    if (daysElapsed(application.applicationDate, redemptionDate) <= 0) {
      throw new BadRequestException(
        'A data de resgate deve ser posterior à data de aplicação',
      );
    }
  }
}
