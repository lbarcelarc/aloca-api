import { Module } from '@nestjs/common';
import { PatrimonyModule } from '../patrimony/patrimony.module';
import { ProjectionService } from './projection.service';
import { ProjectionController } from './projection.controller';

@Module({
  imports: [PatrimonyModule],
  providers: [ProjectionService],
  controllers: [ProjectionController],
  exports: [ProjectionService],
})
export class ProjectionModule {}
