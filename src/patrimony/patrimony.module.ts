import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { PositionWalletAssignment } from '../wallets/entities/position-wallet-assignment.entity';
import { PatrimonyService } from './patrimony.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FixedIncomeApplication,
      PositionWalletAssignment,
    ]),
    PortfolioModule,
  ],
  providers: [PatrimonyService],
  exports: [PatrimonyService],
})
export class PatrimonyModule {}
