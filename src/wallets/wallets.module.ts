import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Wallet } from './entities/wallet.entity';
import { PositionWalletAssignment } from './entities/position-wallet-assignment.entity';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { WalletsService } from './wallets.service';
import { WalletsController } from './wallets.controller';
import { PatrimonyModule } from '../patrimony/patrimony.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Wallet,
      PositionWalletAssignment,
      FixedIncomeApplication,
    ]),
    // Só para o total por carteira em GET /wallets?includeTotals=true.
    PatrimonyModule,
  ],
  providers: [WalletsService],
  controllers: [WalletsController],
  exports: [WalletsService],
})
export class WalletsModule {}
