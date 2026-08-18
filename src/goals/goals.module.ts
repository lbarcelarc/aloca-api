import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Goal } from './entities/goal.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { PatrimonyModule } from '../patrimony/patrimony.module';
import { WalletsModule } from '../wallets/wallets.module';
import { GoalsService } from './goals.service';
import { GoalsController } from './goals.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Goal, Custodian]),
    PatrimonyModule,
    WalletsModule,
  ],
  providers: [GoalsService],
  controllers: [GoalsController],
  exports: [GoalsService],
})
export class GoalsModule {}
