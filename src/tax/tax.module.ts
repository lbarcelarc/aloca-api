import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TaxMonthlyAssessment } from './entities/tax-monthly-assessment.entity';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { TaxService } from './tax.service';
import { TaxController } from './tax.controller';

@Module({
  imports: [TypeOrmModule.forFeature([TaxMonthlyAssessment, Operation, Asset])],
  providers: [TaxService],
  controllers: [TaxController],
  exports: [TaxService],
})
export class TaxModule {}
