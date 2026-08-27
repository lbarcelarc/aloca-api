import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import Decimal from 'decimal.js';
import { DecimalTransformer } from '../../common/database/transformers/decimal.transformer';

/**
 * A ÚLTIMA cotação conhecida de um ticker da B3.
 *
 * ---
 * SEM `userId`, como `index_rates` — e pela mesma razão
 *
 * O preço da PETR4 não pertence a ninguém. Guardar uma linha por usuário
 * seria baixar a mesma cotação N vezes e ainda deixar dois usuários com
 * preços diferentes para o mesmo papel no mesmo instante. É a segunda
 * exceção deliberada à convenção "todo repositório filtra por `userId`", e
 * fica escrita aqui pelo mesmo motivo: a ausência do filtro NÃO é
 * esquecimento.
 *
 * Também não há FK para `assets`: `assets` é POR USUÁRIO, e amarrar uma
 * cotação global a uma linha de um usuário devolveria o problema pela
 * porta dos fundos. A ligação é o TICKER.
 *
 * ---
 * UMA LINHA POR TICKER, NÃO UMA SÉRIE
 *
 * Guardamos só o último preço, e a escolha vem do escopo: o que existe
 * hoje é "quanto vale agora". Série histórica de preço só teria uso para
 * reconstruir patrimônio a mercado em data passada — e isso foi
 * explicitamente recusado (não há backfill de MARKET, porque preço de uma
 * data passada não é reproduzível a partir do nosso ledger).
 *
 * Se um dia a série for necessária, esta tabela vira (ticker, data) e a
 * unique acompanha. Não é o caso agora, e uma tabela que cresce todo dia
 * sem consumidor é custo sem retorno num free tier.
 *
 * ---
 * AS DUAS DATAS, E ELAS NÃO SÃO A MESMA
 *
 * `quotedAt` é quando o PREGÃO negociou aquele preço; `fetchedAt` é
 * quando NÓS perguntamos. Numa segunda-feira de manhã, `quotedAt` é de
 * sexta e `fetchedAt` é de agora — e é `quotedAt` que a tela precisa
 * mostrar, porque é ele que diz o quão velho o número é. Guardar só um
 * dos dois faria "cotação de sexta" e "consulta falhando desde sexta"
 * parecerem a mesma coisa.
 */
@Entity('asset_quotes')
@Index('uq_asset_quotes_ticker', ['ticker'], { unique: true })
export class AssetQuote {
  @PrimaryGeneratedColumn()
  id: number;

  /** Ticker da B3 como o projeto o escreve (PETR4, AAPL34), sem sufixo de provedor. */
  @Column({ type: 'varchar', length: 20 })
  ticker: string;

  @Column({
    type: 'numeric',
    precision: 18,
    scale: 8,
    transformer: new DecimalTransformer(8),
  })
  price: Decimal;

  /**
   * Moeda declarada PELO PROVEDOR, e gravada para poder ser conferida.
   *
   * Não é redundância: o mapeamento de ticker para símbolo do provedor
   * pode resolver para o papel errado (um símbolo sem o sufixo da B3 cai
   * num ativo americano), e aí o preço vem em dólar. Sem câmbio no
   * sistema, somar isso ao patrimônio em reais seria o pior número que
   * este app poderia produzir. O serviço RECUSA gravar o que não for BRL,
   * e a coluna existe para que a recusa seja auditável no dado.
   */
  @Column({ type: 'char', length: 3 })
  currency: string;

  /** Quando o pregão negociou este preço (vem do provedor). */
  @Column({ type: 'timestamptz' })
  quotedAt: Date;

  /** Quando nós buscamos. Sustenta o TTL e denuncia consulta que parou de funcionar. */
  @Column({ type: 'timestamptz' })
  fetchedAt: Date;

  @Column({ type: 'varchar', length: 40 })
  source: string;
}
