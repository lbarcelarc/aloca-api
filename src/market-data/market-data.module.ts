import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IndexRate } from './entities/index-rate.entity';
import { AssetQuote } from './entities/asset-quote.entity';
import { IndexRateCoverage } from './entities/index-rate-coverage.entity';
import { BcbSgsClient } from './bcb-sgs.client';
import { CdiSeriesService } from './cdi-series.service';
import { QuoteProviderClient } from './quote-provider.client';
import { QuoteService } from './quote.service';
import { PriceHistoryService } from './price-history.service';

/**
 * Dados de mercado: a série do CDI (Banco Central) e a cotação de ação
 * brasileira (bloco B).
 *
 * **CRIPTO CONTINUA DE FORA, e é decisão registrada:** a cotação vem em
 * dólar, e não existe câmbio em lugar nenhum deste código. Somar dólar a
 * real no patrimônio seria o pior número que este app poderia produzir, e
 * nada o denunciaria. Cripto exige PTAX antes — outra série, com a
 * decisão própria de qual cotação usar —, e isso é bloco próprio.
 *
 * As duas tabelas deste módulo são GLOBAIS (sem `userId`): CDI e preço de
 * ação não pertencem a ninguém. É a única parte do sistema em que a
 * ausência do filtro multi-tenant é deliberada, e cada entity diz isso.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([IndexRate, IndexRateCoverage, AssetQuote]),
  ],
  providers: [
    BcbSgsClient,
    CdiSeriesService,
    QuoteProviderClient,
    QuoteService,
    PriceHistoryService,
  ],
  exports: [CdiSeriesService, QuoteService, PriceHistoryService],
})
export class MarketDataModule {}
