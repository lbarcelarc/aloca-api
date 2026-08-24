import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Account } from './entities/account.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import { AccountsService } from './accounts.service';
import { AccountBalanceService } from './account-balance.service';
import { CardInvoiceService } from './card-invoice.service';
import { AccountsController } from './accounts.controller';

@Module({
  // Transaction entra por três motivos: o saldo é derivado dos lançamentos
  // (AccountBalanceService), a exclusão/reescrita do saldo inicial precisa
  // saber se a conta já tem histórico (AccountsService), e a fatura do
  // cartão é um agrupamento das transações (CardInvoiceService).
  imports: [TypeOrmModule.forFeature([Account, Transaction])],
  providers: [AccountsService, AccountBalanceService, CardInvoiceService],
  controllers: [AccountsController],
  exports: [AccountsService, AccountBalanceService, CardInvoiceService],
})
export class AccountsModule {}
