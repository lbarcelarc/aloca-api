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
import { TransferApplicationWalletDto } from './dto/transfer-application-wallet.dto';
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
    this.assertNotRedeemed(application, 'simular resgate');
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

    this.assertNotRedeemed(application, 'resgatar');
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

  /**
   * Move a aplicação para outra carteira. Mesma semântica da transferência de
   * posição: é troca de rótulo ORGANIZACIONAL, não evento financeiro — não
   * altera rendimento, IOF, IR nem a apuração fiscal. Isso é verificável, não
   * só declarado: `calculateRedemption` recebe paperType, principal,
   * contractedRate e as duas datas; `walletId` não entra em nenhum cálculo.
   *
   * Existe porque a carteira da aplicação era definida só na criação e não
   * havia como reatribuí-la — uma carteira que recebesse uma aplicação nunca
   * mais podia ser esvaziada, e portanto nunca podia ser excluída (a exclusão
   * é recusada enquanto houver conteúdo).
   *
   * `save(entity)`, nunca `update({ id })`: FixedIncomeApplication está na
   * allow-list de auditoria e o subscriber depende do evento de entity. O
   * UPDATE registra só `walletId`; destino igual à carteira atual não gera
   * diff e, portanto, não gera linha de log.
   */
  async transferWallet(
    id: string,
    userId: string,
    dto: TransferApplicationWalletDto,
  ): Promise<FixedIncomeApplication> {
    const application = await this.findOne(id, userId);
    this.assertNotRedeemed(application, 'transferir de carteira');

    const target = await this.walletsService.findOne(
      userId,
      dto.targetWalletId,
    );

    if (application.walletId === target.id) {
      return application;
    }

    application.walletId = target.id;
    return this.applications.save(application);
  }

  async remove(id: string, userId: string): Promise<void> {
    const application = await this.findOne(id, userId);
    this.assertNotRedeemed(application, 'excluir');
    // softRemove(entity) em vez de softDelete({id}): exclusão por critério não
    // emite evento de entity e não geraria log de auditoria (ver
    // audit/audit.subscriber.ts).
    await this.applications.softRemove(application);
  }

  /**
   * Aplicação RESGATADA está encerrada: o dinheiro já saiu do papel na
   * redemptionDate, com IOF e IR apurados e gravados. Qualquer operação que
   * projete rendimento a partir de principal + applicationDate devolve, para
   * ela, um número que não corresponde a nada — foi o que
   * simulate-redemption fazia até 18/08/2026, respondendo rendimento futuro
   * sobre aplicação já resgatada. Guarda única para simular, resgatar e
   * excluir, para que endpoint novo sobre a aplicação não volte a esquecê-la.
   */
  private assertNotRedeemed(
    application: FixedIncomeApplication,
    acao: string,
  ): void {
    if (application.status !== FixedIncomeStatus.RESGATADA) {
      return;
    }

    const quando = application.redemptionDate
      ? ` em ${application.redemptionDate}`
      : '';
    throw new BadRequestException(
      `Esta aplicação já foi resgatada${quando} e está encerrada: ` +
        `não é possível ${acao}.`,
    );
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
