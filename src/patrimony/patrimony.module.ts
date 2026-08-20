import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { PatrimonyService } from './patrimony.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FixedIncomeApplication]),
    PortfolioModule,
  ],
  providers: [PatrimonyService],
  exports: [PatrimonyService],
})
export class PatrimonyModule {}
