import { Column, Entity, PrimaryColumn } from 'typeorm';
import { MarketIndexType } from './index-rate.entity';

/**
 * A JANELA já baixada de um índice — uma linha por índice.
 *
 * Existe porque "o que temos" NÃO é dedutível das linhas de `index_rates`.
 * Ausência de linha num dia significa duas coisas incompatíveis: dia sem
 * pregão (nada a buscar) ou dia nunca buscado (buraco). Sem esta tabela, um
 * primeiro pedido de 03/2026 a 08/2026 e um segundo de 01/2025 em diante
 * conviveriam com um vão silencioso no meio, e o produtório passaria por
 * cima dele contando MENOS dias úteis do que existiram — rendimento a
 * menos, sem nada acusando.
 *
 * A janela é sempre CONTÍGUA por construção: toda busca cobre a união do
 * que já havia com o que foi pedido, nunca um pedaço solto. É o que torna
 * o buraco impossível em vez de improvável.
 *
 * `coveredThrough` guarda o ÚLTIMO DIA PUBLICADO, não o último dia pedido.
 * A diferença importa: pedir até hoje e receber até anteontem não torna
 * ontem coberto — torna ontem ainda não publicado, e gravar o dia pedido
 * faria a próxima leitura acreditar que já tem o que nunca chegou.
 */
@Entity('index_rate_coverage')
export class IndexRateCoverage {
  @PrimaryColumn({ type: 'enum', enum: MarketIndexType })
  indexType: MarketIndexType;

  @Column({ type: 'date' })
  coveredFrom: string;

  @Column({ type: 'date' })
  coveredThrough: string;

  /**
   * Quando a janela foi atualizada pela última vez. É o que segura o
   * refetch da PONTA: a taxa de hoje nunca está publicada, então sem um
   * TTL toda leitura de dashboard bateria no Banco Central de novo.
   */
  @Column({ type: 'timestamptz' })
  fetchedAt: Date;
}
