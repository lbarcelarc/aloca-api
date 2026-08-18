import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FixedIncomeApplication } from './entities/fixed-income-application.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { FixedIncomeService } from './fixed-income.service';
import { FixedIncomeController } from './fixed-income.controller';
import { WalletsModule } from '../wallets/wallets.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([FixedIncomeApplication, Custodian]),
    WalletsModule,
  ],
  providers: [FixedIncomeService],
  controllers: [FixedIncomeController],
  exports: [FixedIncomeService],
})
export class FixedIncomeModule {}
