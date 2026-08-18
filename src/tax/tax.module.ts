import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TaxMonthlyAssessment } from './entities/tax-monthly-assessment.entity';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { TaxService } from './tax.service';
import { TaxReportService } from './tax-report.service';
import { TaxController } from './tax.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TaxMonthlyAssessment,
      Operation,
      Asset,
      FixedIncomeApplication,
    ]),
  ],
  providers: [TaxService, TaxReportService],
  controllers: [TaxController],
  exports: [TaxService, TaxReportService],
})
export class TaxModule {}
