import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import Groq from 'groq-sdk';
import { PatrimonyModule } from '../patrimony/patrimony.module';
import { RebalanceModule } from '../rebalance/rebalance.module';
import { TaxModule } from '../tax/tax.module';
import { AiInsightsService, GROQ_CLIENT } from './ai-insights.service';
import { AiInsightsController } from './ai-insights.controller';

@Module({
  imports: [ConfigModule, PatrimonyModule, RebalanceModule, TaxModule],
  providers: [
    AiInsightsService,
    {
      provide: GROQ_CLIENT,
      // getOrThrow: falha explícita no boot se GROQ_API_KEY faltar — mesma
      // convenção usada para os segredos de JWT.
      useFactory: (config: ConfigService) =>
        new Groq({ apiKey: config.getOrThrow<string>('GROQ_API_KEY') }),
      inject: [ConfigService],
    },
  ],
  controllers: [AiInsightsController],
  exports: [AiInsightsService],
})
export class AiInsightsModule {}
