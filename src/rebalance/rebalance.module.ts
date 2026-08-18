import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AllocationTarget } from './entities/allocation-target.entity';
import { Asset } from '../assets/entities/asset.entity';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { RebalanceService } from './rebalance.service';
import { RebalanceController } from './rebalance.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([AllocationTarget, Asset, FixedIncomeApplication]),
    PortfolioModule,
  ],
  providers: [RebalanceService],
  controllers: [RebalanceController],
  exports: [RebalanceService],
})
export class RebalanceModule {}
