import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FixedIncomeApplication } from './entities/fixed-income-application.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { MarketDataModule } from '../market-data/market-data.module';
import { FixedIncomeService } from './fixed-income.service';
import { FixedIncomeController } from './fixed-income.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([FixedIncomeApplication, Custodian]),
    MarketDataModule,
  ],
  providers: [FixedIncomeService],
  controllers: [FixedIncomeController],
  exports: [FixedIncomeService],
})
export class FixedIncomeModule {}
