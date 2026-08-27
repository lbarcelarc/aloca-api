import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { MarketDataModule } from '../market-data/market-data.module';
import { PortfolioService } from './portfolio.service';
import { PortfolioController } from './portfolio.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Operation, Asset, Custodian]),
    // A cotação entra na LINHA da posição, então o módulo do fato depende
    // do módulo do preço — e não o contrário.
    MarketDataModule,
  ],
  providers: [PortfolioService],
  controllers: [PortfolioController],
  exports: [PortfolioService],
})
export class PortfolioModule {}
