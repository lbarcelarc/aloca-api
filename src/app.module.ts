import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { typeOrmConfig } from './common/database/typeorm.config';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { TransactionsModule } from './transactions/transactions.module';
import { BudgetsModule } from './budgets/budgets.module';
import { GoalsModule } from './goals/goals.module';
import { WalletsModule } from './wallets/wallets.module';
import { AssetsModule } from './assets/assets.module';
import { CustodiansModule } from './custodians/custodians.module';
import { OperationsModule } from './operations/operations.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { FixedIncomeModule } from './fixed-income/fixed-income.module';
import { TaxModule } from './tax/tax.module';
import { RebalanceModule } from './rebalance/rebalance.module';
import { ProjectionModule } from './projection/projection.module';
import { AiInsightsModule } from './ai-insights/ai-insights.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { MarketDataModule } from './market-data/market-data.module';
import { AuditModule } from './audit/audit.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: typeOrmConfig,
    }),
    AuthModule,
    UsersModule,
    TransactionsModule,
    BudgetsModule,
    GoalsModule,
    WalletsModule,
    AssetsModule,
    CustodiansModule,
    OperationsModule,
    PortfolioModule,
    FixedIncomeModule,
    TaxModule,
    RebalanceModule,
    ProjectionModule,
    AiInsightsModule,
    DashboardModule,
    MarketDataModule,
    AuditModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
