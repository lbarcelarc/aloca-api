import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Account } from './entities/account.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import { AccountsService } from './accounts.service';
import { AccountBalanceService } from './account-balance.service';
import { AccountsController } from './accounts.controller';

@Module({
  // Transaction entra por dois motivos: o saldo é derivado dos lançamentos
  // (AccountBalanceService) e a exclusão/reescrita do saldo inicial precisa
  // saber se a conta já tem histórico (AccountsService).
  imports: [TypeOrmModule.forFeature([Account, Transaction])],
  providers: [AccountsService, AccountBalanceService],
  controllers: [AccountsController],
  exports: [AccountsService, AccountBalanceService],
})
export class AccountsModule {}
