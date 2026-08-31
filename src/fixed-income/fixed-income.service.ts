import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { dataBr } from '../common/text/pt-br';
import { Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Custodian } from '../custodians/entities/custodian.entity';
import {
  FixedIncomeApplication,
  FixedIncomeIndexType,
  FixedIncomeRateMode,
  FixedIncomeStatus,
} from './entities/fixed-income-application.entity';
import { CreateApplicationDto } from './dto/create-application.dto';
import { RedeemApplicationDto } from './dto/redeem-application.dto';
import {
  calculateRedemption,
  RedemptionResult,
  RedemptionYield,
} from './utils/redemption-calculator.util';
import { daysElapsed } from './utils/days-elapsed.util';
import { CdiSeriesService } from '../market-data/cdi-series.service';
import { compoundFactor } from '../market-data/utils/compound-factor.util';
import { addDays } from '../market-data/utils/date-window.util';
import { conflict, semCampo } from '../common/http/conflict';

@Injectable()
export class FixedIncomeService {
  constructor(
    @InjectRepository(FixedIncomeApplication)
    private readonly applications: Repository<FixedIncomeApplication>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    private readonly cdiSeries: CdiSeriesService,
  ) {}

  async create(
    userId: number,
    dto: CreateApplicationDto,
  ): Promise<FixedIncomeApplication> {
    const custodian = await this.custodians.findOne({
      where: { id: dto.custodianId, userId },
    });
    if (!custodian) {
      throw new NotFoundException('Corretora/custodiante não encontrada');
    }

    const rateMode = dto.rateMode ?? FixedIncomeRateMode.RESOLVED;
    this.assertRateShape(rateMode, dto);

    const application = this.applications.create({
      userId,
      custodianId: dto.custodianId,
      paperType: dto.paperType,
      indexType: dto.indexType,
      rateMode,
      contractedRate: dto.contractedRate
        ? new Decimal(dto.contractedRate)
        : null,
      indexPercentage: dto.indexPercentage
        ? new Decimal(dto.indexPercentage)
        : null,
      principal: new Decimal(dto.principal),
      applicationDate: dto.applicationDate,
      status: FixedIncomeStatus.ATIVA,
    });

    return this.applications.save(application);
  }

  findAll(userId: number): Promise<FixedIncomeApplication[]> {
    return this.applications.find({
      where: { userId },
      order: { applicationDate: 'DESC' },
    });
  }

  async findOne(id: number, userId: number): Promise<FixedIncomeApplication> {
    const application = await this.applications.findOne({
      where: { id, userId },
    });
    if (!application) {
      throw new NotFoundException('Aplicação não encontrada');
    }
    return application;
  }

  async simulateRedemption(
    id: number,
    userId: number,
    dto: RedeemApplicationDto,
  ): Promise<RedemptionResult> {
    const application = await this.findOne(id, userId);
    this.assertNotRedeemed(application, 'simular resgate');
    this.assertRedeemableDate(application, dto.redemptionDate);

    const yieldSpec = await this.resolveYield(application, dto.redemptionDate);

    // Simular ACEITA cobertura incompleta, e registrar o resgate não. A
    // simulação é uma pergunta ("quanto teria hoje"), e responder "até
    // 22/08, faltam dois dias de CDI" é uma resposta útil e honesta —
    // ainda mais porque a alternativa seria recusar a tela inteira todo
    // dia em que a taxa de ontem ainda não saiu.
    return calculateRedemption({
      paperType: application.paperType,
      principal: application.principal,
      applicationDate: application.applicationDate,
      redemptionDate: dto.redemptionDate,
      yieldSpec,
    });
  }

  async redeem(
    id: number,
    userId: number,
    dto: RedeemApplicationDto,
  ): Promise<FixedIncomeApplication> {
    const application = await this.findOne(id, userId);

    this.assertNotRedeemed(application, 'resgatar');
    this.assertRedeemableDate(application, dto.redemptionDate);

    const yieldSpec = await this.resolveYield(application, dto.redemptionDate);
    this.assertCoverageComplete(yieldSpec);

    const result = calculateRedemption({
      paperType: application.paperType,
      principal: application.principal,
      applicationDate: application.applicationDate,
      redemptionDate: dto.redemptionDate,
      yieldSpec,
    });

    application.status = FixedIncomeStatus.RESGATADA;
    application.redemptionDate = dto.redemptionDate;
    application.grossRedemptionValue = result.grossValue;
    application.iofWithheld = result.iofWithheld;
    application.irWithheld = result.irWithheld;
    application.netRedemptionValue = result.netValue;

    return this.applications.save(application);
  }

  async remove(id: number, userId: number): Promise<void> {
    const application = await this.findOne(id, userId);
    this.assertNotRedeemed(application, 'excluir');
    // softRemove(entity) em vez de softDelete({id}): exclusão pela entity
    // carregada passa pela validação e pelos hooks de entidade do TypeORM,
    // que a exclusão por critério pula.
    await this.applications.softRemove(application);
  }

  /**
   * De onde sai o fator de rendimento desta aplicação.
   *
   * Em `INDEXED`, o intervalo é SEMIABERTO: rende da data da aplicação
   * (inclusive) até a VÉSPERA do resgate. O dia do resgate não acresce —
   * é o que faz dois períodos emendados somarem exatamente o período
   * inteiro, e é a propriedade que o produtório precisa ter para ser
   * verificável.
   */
  private async resolveYield(
    application: FixedIncomeApplication,
    redemptionDate: string,
  ): Promise<RedemptionYield> {
    if (application.rateMode === FixedIncomeRateMode.RESOLVED) {
      if (!application.contractedRate) {
        // Estado impossível: o CHECK do banco exige contractedRate em
        // RESOLVED. Estoura com nome em vez de render zero, na mesma
        // escolha do cadastro faltante em listPositions.
        throw new InternalServerErrorException(
          `Aplicação ${application.id} está em rateMode RESOLVED sem taxa contratada.`,
        );
      }
      return {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: application.contractedRate,
      };
    }

    if (!application.indexPercentage) {
      throw new InternalServerErrorException(
        `Aplicação ${application.id} está em rateMode INDEXED sem percentual do indexador.`,
      );
    }

    const window = await this.cdiSeries.window(
      application.applicationDate,
      addDays(redemptionDate, -1),
    );

    return {
      mode: FixedIncomeRateMode.INDEXED,
      growthFactor: compoundFactor(window.rates, application.indexPercentage),
      coverage: window.coverage,
    };
  }

  /**
   * Registrar resgate com cobertura incompleta é RECUSADO.
   *
   * O resgate persiste valores FINAIS em `grossRedemptionValue`,
   * `irWithheld` e companhia: gravar um número que se sabe curto o
   * congela errado para sempre, e nada depois diria que ele estava
   * incompleto. A simulação, que não grava nada, segue liberada.
   *
   * 409 e não 503: não é a fonte que está fora do ar (se estivesse, o
   * `CdiSeriesService` já teria estourado), é um estado temporário do
   * mundo — a taxa daquele dia ainda não foi publicada.
   */
  private assertCoverageComplete(yieldSpec: RedemptionYield): void {
    if (
      yieldSpec.mode !== FixedIncomeRateMode.INDEXED ||
      yieldSpec.coverage.complete
    ) {
      return;
    }

    const { coveredThrough, through } = yieldSpec.coverage;
    throw conflict(
      // `coveredThrough` é nulo quando nada do período foi publicado —
      // interpolado direto, imprimia "null" na recusa.
      (coveredThrough
        ? `A série do CDI está publicada até ${dataBr(coveredThrough)}, e o resgate `
        : 'A série do CDI ainda não tem nenhum dia publicado no período, e o resgate ') +
        `precisa dela até ${dataBr(through)}. Registrar agora gravaria um valor ` +
        `menor que o devido, em definitivo. Aguarde a publicação (costuma ` +
        `sair no dia útil seguinte) ou simule o resgate, que aceita ` +
        `cobertura parcial e declara até onde foi.`,
      semCampo('serie-incompleta'),
    );
  }

  /**
   * A forma do par (modo, taxa) — a mesma que o CHECK
   * `chk_fixed_income_rate_shape` garante no banco.
   *
   * Está nos dois lugares de propósito, e não é redundância inútil: o
   * banco impede a linha malformada, o service diz O QUE FAZER. Campo
   * recusado com a razão escrita, nunca ignorado em silêncio — mesmo
   * padrão do `UpdateTransactionDto` e do `PATCH /operations/:id`.
   */
  private assertRateShape(
    rateMode: FixedIncomeRateMode,
    dto: CreateApplicationDto,
  ): void {
    if (rateMode === FixedIncomeRateMode.RESOLVED) {
      if (!dto.contractedRate) {
        throw new BadRequestException(
          'Neste modo a taxa é a efetiva anualizada, e ela é obrigatória ' +
            '(ex.: "13.65" para 13,65% ao ano).',
        );
      }
      if (dto.indexPercentage) {
        throw new BadRequestException(
          'O percentual do indexador só vale quando a taxa foi contratada ' +
            'como percentual dele. Neste modo a taxa já vem resolvida.',
        );
      }
      return;
    }

    if (!dto.indexPercentage) {
      throw new BadRequestException(
        'Neste modo a taxa é um percentual do indexador, e ele é ' +
          'obrigatório (ex.: "115" para 115% do CDI).',
      );
    }
    if (dto.contractedRate) {
      throw new BadRequestException(
        'A taxa efetiva não vale quando o contrato é um percentual do ' +
          'indexador: ela é derivada da série real dele, dia útil a dia ' +
          'útil, e não informada. Informe só o percentual.',
      );
    }
    if (dto.indexType !== FixedIncomeIndexType.CDI) {
      throw new BadRequestException(
        `Contratar como percentual do indexador só está disponível para o ` +
          `CDI, não para ${dto.indexType}. O IPCA tem defasagem de ` +
          'publicação e regra de pro-rata próprias, que ficaram fora deste ' +
          'escopo: para esse papel, informe a taxa efetiva anualizada.',
      );
    }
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
