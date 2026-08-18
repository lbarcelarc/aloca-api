import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { TaxService } from './tax.service';
import { TaxReportService } from './tax-report.service';
import { FindAssessmentsQueryDto } from './dto/find-assessments-query.dto';
import { FindMonthlyReportQueryDto } from './dto/find-monthly-report-query.dto';
import { FindAnnualReportQueryDto } from './dto/find-annual-report-query.dto';
import { buildAnnualTaxReportCsv } from './utils/tax-report-csv.util';

const ASSESSMENT_EXAMPLE = {
  referenceMonth: '2026-03-01',
  assetClass: 'ACOES',
  modality: 'SWING',
  totalSold: '33000.00',
  grossResult: '3000.00',
  isExempt: false,
  lossCarriedForward: '0.00',
  taxableGain: '3000.00',
  taxDue: '450.00',
  lossCarriedToNextMonth: '0.00',
};

@ApiTags('tax')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('tax')
export class TaxController {
  constructor(
    private readonly taxService: TaxService,
    private readonly taxReportService: TaxReportService,
  ) {}

  @Get('assessments/:year/:month')
  @ApiOperation({
    summary: 'Apuração fiscal (ações/BDR e cripto) de um mês específico',
    description:
      'Recalcula o ledger inteiro antes de responder — nunca serve dado dessincronizado.',
  })
  @ApiOkResponse({
    description:
      'Linhas de apuração do mês (uma por classe+modalidade com movimento).',
    schema: { example: [ASSESSMENT_EXAMPLE] },
  })
  getMonth(
    @CurrentUser() user: AuthenticatedUser,
    @Param('year', ParseIntPipe) year: number,
    @Param('month', ParseIntPipe) month: number,
    @Query() query: FindAssessmentsQueryDto,
  ) {
    return this.taxService.getMonth(user.userId, year, month, query.assetClass);
  }

  @Get('assessments/:year')
  @ApiOperation({ summary: 'Apuração fiscal de todos os meses de um ano' })
  @ApiOkResponse({
    description:
      'Linhas de apuração do ano, ordenadas por mês/classe/modalidade.',
    schema: { example: [ASSESSMENT_EXAMPLE] },
  })
  getYear(
    @CurrentUser() user: AuthenticatedUser,
    @Param('year', ParseIntPipe) year: number,
    @Query() query: FindAssessmentsQueryDto,
  ) {
    return this.taxService.getYear(user.userId, year, query.assetClass);
  }

  @Get('report/monthly')
  @ApiOperation({
    summary:
      'Relatório consolidado de IR de um mês (ações + cripto + renda fixa)',
    description:
      'Une a apuração mensal de ações/cripto com os resgates de renda fixa ocorridos no mês, e calcula a data-limite do DARF.',
  })
  @ApiOkResponse({
    description: 'Relatório mensal consolidado.',
    schema: {
      example: {
        year: 2026,
        month: 3,
        referenceMonth: '2026-03-01',
        stocks: { swing: ASSESSMENT_EXAMPLE, day: null },
        crypto: {
          totalSold: '50000.00',
          grossResult: '30000.00',
          isExempt: false,
          lossCarriedForward: '0.00',
          taxableGain: '30000.00',
          taxDue: '4500.00',
          lossCarriedToNextMonth: '0.00',
        },
        fixedIncome: {
          redemptions: [
            {
              applicationId: '8221ab7d-241e-4f26-a22d-02c1d191f4ca',
              paperType: 'CDB',
              custodianId: '5a709f78-4259-4840-8e5d-f16b70a33797',
              principal: '10000.00',
              applicationDate: '2025-01-01',
              redemptionDate: '2026-03-10',
              grossYield: '1560.24',
              iofWithheld: '0.00',
              irWithheld: '273.04',
              netRedemptionValue: '11287.20',
            },
          ],
        },
        totalTaxDueViaDarf: '4950.00',
        totalIrWithheldAtSource: '273.04',
        totalIofWithheld: '0.00',
        darfDueDate: '2026-04-30',
      },
    },
  })
  getMonthlyReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindMonthlyReportQueryDto,
  ) {
    return this.taxReportService.getMonthlyReport(
      user.userId,
      query.year,
      query.month,
    );
  }

  @Get('report/annual')
  @ApiOperation({
    summary:
      'Relatório consolidado de IR do ano, com o detalhamento dos 12 meses',
  })
  @ApiOkResponse({
    description:
      'Totais anuais por classe fiscal (incluindo prejuízo remanescente ao fim do ano) + os 12 meses detalhados.',
  })
  getAnnualReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindAnnualReportQueryDto,
  ) {
    return this.taxReportService.getAnnualReport(user.userId, query.year);
  }

  @Get('report/annual/csv')
  @ApiOperation({
    summary:
      'Exporta o relatório anual em CSV, uma linha por evento tributável',
  })
  @ApiProduces('text/csv')
  @ApiResponse({
    status: 200,
    description: 'Arquivo CSV para download (Content-Disposition: attachment).',
  })
  async exportAnnualReportCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindAnnualReportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.taxReportService.getAnnualReport(
      user.userId,
      query.year,
    );
    const csv = buildAnnualTaxReportCsv(report);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ir-${query.year}.csv"`,
    );
    return csv;
  }
}
