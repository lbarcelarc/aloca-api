import { Module } from '@nestjs/common';
import { PatrimonyModule } from '../patrimony/patrimony.module';
import { TaxModule } from '../tax/tax.module';
import { DashboardService } from './dashboard.service';
import { DashboardController } from './dashboard.controller';

/**
 * EXCEÇÃO DELIBERADA à organização por domínio: este é o único módulo do
 * projeto cuja razão de existir é o FORMATO DE UMA TELA (a Início do
 * `aloca-web`), não um domínio de negócio. Não é desorganização a corrigir
 * — é o agregador que dá à tela uma fonte única, no lugar de fazê-la juntar
 * três chamadas e somar dinheiro no front.
 *
 * A regra que mantém isso saudável: aqui NÃO se calcula nada. O módulo só
 * compõe resultados prontos de PatrimonyModule e TaxModule. Cálculo novo
 * pertence ao módulo do domínio correspondente.
 *
 * Por que não um controller no PatrimonyModule, que seria o palpite óbvio:
 * `PatrimonyService` é núcleo de cálculo sem controller, consumido também
 * por projection. Dar a ele a montagem do dashboard o faria depender de
 * TaxModule — e, enquanto existiu o campo de rebalance, de RebalanceModule,
 * que por sua vez injetava PatrimonyService: ciclo. O rebalance já saiu, mas
 * o argumento vale para o próximo módulo que quiser um campo aqui.
 *
 * As dependências são de mão única (dashboard → patrimony, tax) e nada
 * depende deste módulo, então removê-lo um dia é apagar uma pasta.
 */
@Module({
  imports: [PatrimonyModule, TaxModule],
  providers: [DashboardService],
  controllers: [DashboardController],
})
export class DashboardModule {}
