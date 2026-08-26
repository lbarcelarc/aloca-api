import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import Decimal from 'decimal.js';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

/**
 * Índices de mercado com série pública. Hoje só CDI — Selic e IPCA ficaram
 * de fora do escopo mínimo por decisão registrada (IPCA tem defasagem de
 * publicação e regra de pro-rata próprias, que erradas dão número plausível
 * e errado o ano inteiro).
 *
 * ACRESCENTAR VALOR AQUI EXIGE A DANÇA DE TIPO NOVO da migration do Bloco
 * 4a: `ALTER TYPE ... ADD VALUE` adiciona o valor mas o Postgres não deixa
 * usá-lo na mesma transação, e o CHECK de `fixed_income_applications`
 * referencia `'CDI'` literalmente. Migration que falha derruba o
 * `start:render` inteiro, não só a feature.
 */
export enum MarketIndexType {
  CDI = 'CDI',
}

/**
 * Um dia de taxa de um índice público. Uma linha por (índice, data).
 *
 * ---
 * POR QUE ESTA TABELA NÃO TEM `userId`
 *
 * É a PRIMEIRA exceção à convenção "todo repositório filtra por `userId`",
 * e ela é deliberada: o CDI de 12/03/2026 não pertence a ninguém. Baixar a
 * mesma série uma vez por usuário seria a versão cara de um erro
 * conceitual — e multi-tenancy aqui não protegeria nada, porque não há
 * nada de ninguém para vazar.
 *
 * A consequência prática, para quem for mexer: qualquer leitura desta
 * tabela é global de propósito, e a ausência do filtro NÃO é esquecimento.
 *
 * ---
 * ESTA TABELA É CACHE, NÃO FONTE DA VERDADE
 *
 * Aqui a regra do snapshot de patrimônio NÃO se aplica, e a diferença é o
 * que decide todo o desenho. O snapshot materializa porque preço de
 * mercado numa data passada é IRREPRODUZÍVEL. O CDI não é: está no SGS do
 * Banco Central para sempre e é a mesma resposta hoje e daqui a dois anos.
 *
 * Por isso o preenchimento pode ser preguiçoso (na leitura, sob demanda) e
 * não precisa de CRON confiável: apagar esta tabela inteira custa uma
 * chamada HTTP, não perde dado. É a mesma lógica do backfill da série a
 * custo — o que é função de uma fonte externa estável é reconstruível.
 */
@Entity('index_rates')
@Index('uq_index_rates_index_date', ['indexType', 'referenceDate'], {
  unique: true,
})
export class IndexRate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'enum', enum: MarketIndexType })
  indexType: MarketIndexType;

  /** Dia útil a que a taxa se refere. Dia sem linha é dia sem pregão. */
  @Column({ type: 'date' })
  referenceDate: string;

  /**
   * Taxa do dia em PERCENTUAL AO DIA ÚTIL, exatamente como a série 12 do
   * SGS publica (ex: 0.052531 = 0,052531% no dia). Não é taxa anual, e
   * confundir as duas erra o rendimento por duas ordens de grandeza.
   */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 8,
    transformer: new DecimalTransformer(8),
  })
  dailyRate: Decimal;

  /** De onde veio, ex: `BCB_SGS_12`. Fica na linha para que uma troca de fonte seja visível no dado. */
  @Column({ type: 'varchar', length: 40 })
  source: string;

  @Column({ type: 'timestamptz' })
  fetchedAt: Date;
}
