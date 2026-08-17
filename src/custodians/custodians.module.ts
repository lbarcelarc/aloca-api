import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Custodian } from './entities/custodian.entity';
import { CustodiansService } from './custodians.service';
import { CustodiansController } from './custodians.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Custodian])],
  providers: [CustodiansService],
  controllers: [CustodiansController],
  exports: [CustodiansService],
})
export class CustodiansModule {}
