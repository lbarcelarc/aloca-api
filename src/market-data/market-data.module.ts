import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IndexRate } from './entities/index-rate.entity';
import { IndexRateCoverage } from './entities/index-rate-coverage.entity';
import { BcbSgsClient } from './bcb-sgs.client';
import { CdiSeriesService } from './cdi-series.service';

/**
 * Séries de índice público. Hoje só o CDI (série 12 do SGS), que é o que
 * resolve "115% do CDI" sem que o usuário precise converter para taxa
 * efetiva na mão.
 *
 * NÃO tem cotação de ação nem de cripto, e a ausência é decisão: preço de
 * mercado muda o que "patrimônio" significa no app inteiro (obriga a
 * rever `getCurrentTotal`, `getCompositionByClass`, `/dashboard/summary` e
 * `/projection`), depende de fonte com limite ou custo, e no caso de
 * cripto exige câmbio, que não existe em lugar nenhum deste código. É
 * orçamento próprio, não carona nesta.
 */
@Module({
  imports: [TypeOrmModule.forFeature([IndexRate, IndexRateCoverage])],
  providers: [BcbSgsClient, CdiSeriesService],
  exports: [CdiSeriesService],
})
export class MarketDataModule {}
