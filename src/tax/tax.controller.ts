import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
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

@UseGuards(JwtAuthGuard)
@Controller('tax')
export class TaxController {
  constructor(
    private readonly taxService: TaxService,
    private readonly taxReportService: TaxReportService,
  ) {}

  @Get('assessments/:year/:month')
  getMonth(
    @CurrentUser() user: AuthenticatedUser,
    @Param('year', ParseIntPipe) year: number,
    @Param('month', ParseIntPipe) month: number,
    @Query() query: FindAssessmentsQueryDto,
  ) {
    return this.taxService.getMonth(user.userId, year, month, query.assetClass);
  }

  @Get('assessments/:year')
  getYear(
    @CurrentUser() user: AuthenticatedUser,
    @Param('year', ParseIntPipe) year: number,
    @Query() query: FindAssessmentsQueryDto,
  ) {
    return this.taxService.getYear(user.userId, year, query.assetClass);
  }

  @Get('report/monthly')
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
  getAnnualReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FindAnnualReportQueryDto,
  ) {
    return this.taxReportService.getAnnualReport(user.userId, query.year);
  }

  @Get('report/annual/csv')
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
