import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { typeOrmConfig } from './common/database/typeorm.config';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { TransactionsModule } from './transactions/transactions.module';
import { RecurrencesModule } from './recurrences/recurrences.module';
import { AccountsModule } from './accounts/accounts.module';
import { BudgetsModule } from './budgets/budgets.module';
import { AssetsModule } from './assets/assets.module';
import { CustodiansModule } from './custodians/custodians.module';
import { OperationsModule } from './operations/operations.module';
import { ImportsModule } from './imports/imports.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { FixedIncomeModule } from './fixed-income/fixed-income.module';
import { TaxModule } from './tax/tax.module';
import { ProjectionModule } from './projection/projection.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { MarketDataModule } from './market-data/market-data.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: typeOrmConfig,
    }),
    AuthModule,
    UsersModule,
    TransactionsModule,
    RecurrencesModule,
    AccountsModule,
    BudgetsModule,
    AssetsModule,
    CustodiansModule,
    OperationsModule,
    ImportsModule,
    PortfolioModule,
    FixedIncomeModule,
    TaxModule,
    ProjectionModule,
    DashboardModule,
    MarketDataModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
