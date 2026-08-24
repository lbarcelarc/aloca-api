import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Custodian } from './entities/custodian.entity';
import { Operation } from '../operations/entities/operation.entity';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { CustodiansService } from './custodians.service';
import { CustodiansController } from './custodians.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Custodian, Operation, FixedIncomeApplication]),
  ],
  providers: [CustodiansService],
  controllers: [CustodiansController],
  exports: [CustodiansService],
})
export class CustodiansModule {}
