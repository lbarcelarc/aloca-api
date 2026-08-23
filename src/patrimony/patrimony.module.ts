import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { PatrimonyService } from './patrimony.service';
import { PatrimonySnapshot } from './entities/patrimony-snapshot.entity';
import { PatrimonySnapshotService } from './patrimony-snapshot.service';
import { PatrimonyController } from './patrimony.controller';

@Module({
  // Operation e Asset entram pelo cálculo COM DATA DE CORTE: o snapshot
  // não pode usar `listPositions`, que só sabe do estado de agora.
  imports: [
    TypeOrmModule.forFeature([
      FixedIncomeApplication,
      Operation,
      Asset,
      PatrimonySnapshot,
    ]),
    PortfolioModule,
  ],
  providers: [PatrimonyService, PatrimonySnapshotService],
  controllers: [PatrimonyController],
  exports: [PatrimonyService, PatrimonySnapshotService],
})
export class PatrimonyModule {}
