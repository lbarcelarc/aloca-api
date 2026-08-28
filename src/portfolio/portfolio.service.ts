import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { Operation } from '../operations/entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { QuoteService } from '../market-data/quote.service';
import {
  CorporateEventHint,
  corporateEventHint,
} from './utils/corporate-event-hint.util';
import {
  MONEY_SCALE,
  PRICE_SCALE,
  ResponseScale,
} from '../common/serialization/response-scale.decorator';
import { Custodian } from '../custodians/entities/custodian.entity';
import {
  calculatePosition,
  Position,
} from '../operations/utils/position-calculator.util';

/**
 * Classe (e não interface) pelo mesmo motivo de Position: a escala de saída
 * é declarada na classe e só sobrevive em instância. Herdar de Position traz
 * as escalas declaradas lá (quantidade 8, preço 8, custo 2).
 */
/**
 * COMO a linha foi valorizada. Viaja no payload por linha, e não só no
 * total: numa carteira com dez papéis, dois sem preço, um total que só
 * diz "misto" não permite à tela apontar QUAIS estão a custo.
 */
export enum PositionValuation {
  /** `marketValue` = quantidade x preço do provedor. */
  MARKET = 'MARKET',
  /** Sem preço: `marketValue` é null e vale o `totalCost`. */
  COST = 'COST',
}

export class PortfolioPosition extends Position {
  asset: Asset;
  custodian: Custodian;

  /**
   * Valor a preço de mercado, ou **null quando não há cotação**.
   *
   * NULL, e nunca zero: zero é um número plausível numa tela e faria o
   * patrimônio encolher sem nada ter sido vendido. E a linha nunca some —
   * a posição é FATO DO LEDGER, existe porque houve compra, e sumir com
   * ela por falta de preço esconderia patrimônio.
   */
  @ResponseScale(MONEY_SCALE)
  marketValue: Decimal | null;

  /** Preço unitário usado, ou null. */
  @ResponseScale(PRICE_SCALE)
  marketPrice: Decimal | null;

  /**
   * Quando o PREGÃO negociou esse preço — não quando nós perguntamos.
   * É o que diz o quão velho o número é: numa segunda de manhã, é sexta.
   */
  priceAsOf: string | null;

  /** `MARKET` ou `COST`. Em `COST`, `valuationReason` diz por quê. */
  valuation: PositionValuation;

  /** Preenchido só em `COST`: a razão de não haver preço, em texto. */
  valuationReason: string | null;

  /**
   * Suspeita de evento corporativo não importado, ou `null` — que é o
   * caso normal e o único caso quando não há cotação.
   *
   * É uma PERGUNTA, nunca um diagnóstico: a mesma razão sai de um
   * desdobramento não lançado e de uma queda de verdade, e o número não
   * distingue os dois. Ver `corporateEventHint`.
   */
  corporateEventHint: CorporateEventHint | null;

  constructor(
    asset: Asset,
    custodian: Custodian,
    position: Position,
    quote?: { price: Decimal; quotedAt: Date } | null,
  ) {
    super(position.quantity, position.avgPrice, position.totalCost);
    this.asset = asset;
    this.custodian = custodian;

    // A suspeita depende dos DOIS lados: sem cotação ela é null, e a
    // linha já diz que está valorizada a custo.
    this.corporateEventHint = corporateEventHint(
      position.avgPrice,
      quote?.price ?? null,
    );

    if (quote) {
      this.marketPrice = quote.price;
      this.marketValue = position.quantity.times(quote.price);
      this.priceAsOf = quote.quotedAt.toISOString();
      this.valuation = PositionValuation.MARKET;
      this.valuationReason = null;
    } else {
      this.marketPrice = null;
      this.marketValue = null;
      this.priceAsOf = null;
      this.valuation = PositionValuation.COST;
      this.valuationReason =
        'Sem cotação para este ticker: o provedor não respondeu ou não ' +
        'conhece o papel. O valor exibido é o CUSTO DE AQUISIÇÃO, não o de ' +
        'mercado.';
    }
  }
}

@Injectable()
export class PortfolioService {
  constructor(
    @InjectRepository(Operation)
    private readonly operations: Repository<Operation>,
    @InjectRepository(Asset)
    private readonly assets: Repository<Asset>,
    @InjectRepository(Custodian)
    private readonly custodians: Repository<Custodian>,
    private readonly quotes: QuoteService,
  ) {}

  /**
   * Continua ESTRITO de propósito: cadastro apagado responde 404 aqui.
   * A rota é a consulta de UM par pedido explicitamente, e devolver o
   * registro apagado como se estivesse ativo seria pior que a recusa. A
   * tolerância vive em `listPositions`, onde o custo de recusar é derrubar
   * a lista inteira por causa de uma linha.
   */
  async getPosition(
    userId: number,
    assetId: number,
    custodianId: number,
  ): Promise<PortfolioPosition> {
    const [asset, custodian] = await Promise.all([
      this.assets.findOne({ where: { id: assetId, userId } }),
      this.custodians.findOne({ where: { id: custodianId, userId } }),
    ]);
    if (!asset) throw new NotFoundException('Ativo não encontrado');
    if (!custodian) {
      throw new NotFoundException('Corretora/custodiante não encontrada');
    }

    const operations = await this.operations.find({
      where: { userId, assetId, custodianId },
    });
    const position = calculatePosition(operations);
    const quotes = await this.quotes.getQuotes([asset.ticker]);

    return new PortfolioPosition(
      asset,
      custodian,
      position,
      quotes.get(asset.ticker.toUpperCase()) ?? null,
    );
  }

  /**
   * Posições de todo o usuário, sem recorte organizacional nenhum: posição é
   * FATO (o que a corretora guarda, com que preço médio). Quando existiu um
   * eixo de rótulo no produto — as carteiras da Fase 6b —, o recorte foi
   * aplicado DEPOIS, sobre as posições já calculadas, e nunca aqui dentro.
   *
   * Vale registrar o motivo, porque ele sobrevive à feature: manter o recorte
   * fora daqui é o que impede o módulo do fato de depender do módulo do
   * rótulo, e é o que mantinha o grafo de módulos sem ciclo.
   *
   * CARREGA ATIVO E CORRETORA COM `withDeleted`, e isso não é detalhe de
   * performance. Antes, cada par chamava `getPosition`, que faz `findOne`
   * SEM soft-deletados e lança 404: uma única corretora apagada com
   * operações derrubava a LISTA INTEIRA com 404, não só a linha dela — e
   * junto o `GET /dashboard/summary`, que consome estas posições
   * (reproduzido em banco de teste em 24/08/2026).
   *
   * A guarda de `CustodiansService.remove` impede casos NOVOS, mas não
   * desfaz o que já foi apagado: a operação continua no banco apontando
   * para a linha soft-deletada. Aqui a posição é fato do ledger, então ela
   * EXISTE mesmo com o cadastro apagado, e some-la seria esconder
   * patrimônio. O `deletedAt` do ativo e da corretora viaja no payload, que
   * é o que permite ao front marcar a linha como cadastro apagado em vez de
   * exibi-la como ativa.
   *
   * As entidades não podem faltar: as duas FKs são RESTRICT, então nenhum
   * hard delete é possível enquanto houver operação. Faltar é estado
   * impossível, e o erro diz isso em vez de sumir com a linha.
   */
  async listPositions(
    userId: number,
    includeZero = false,
  ): Promise<PortfolioPosition[]> {
    const pairs = await this.operations
      .createQueryBuilder('o')
      .select('o.assetId', 'assetId')
      .addSelect('o.custodianId', 'custodianId')
      .where('o.userId = :userId', { userId })
      .groupBy('o.assetId')
      .addGroupBy('o.custodianId')
      .getRawMany<{ assetId: number; custodianId: number }>();

    if (pairs.length === 0) return [];

    const [assets, custodians] = await Promise.all([
      this.assets.find({
        where: { userId, id: In(pairs.map((p) => p.assetId)) },
        withDeleted: true,
      }),
      this.custodians.find({
        where: { userId, id: In(pairs.map((p) => p.custodianId)) },
        withDeleted: true,
      }),
    ]);
    const assetById = new Map(assets.map((a) => [a.id, a]));
    const custodianById = new Map(custodians.map((c) => [c.id, c]));

    // UMA consulta de cotação para a carteira inteira, antes do laço:
    // uma por par bateria no provedor N vezes por carregamento de tela, e
    // é assim que se é bloqueado por um serviço gratuito e não oficial.
    const quotes = await this.quotes.getQuotes(
      [...assetById.values()].map((a) => a.ticker),
    );

    const positions: PortfolioPosition[] = [];
    for (const pair of pairs) {
      const asset = assetById.get(pair.assetId);
      const custodian = custodianById.get(pair.custodianId);
      if (!asset || !custodian) {
        throw new Error(
          `Posição órfã: operações do usuário ${userId} referenciam ativo ` +
            `${pair.assetId} / corretora ${pair.custodianId}, que não estão ` +
            'no banco nem entre os apagados. As FKs são RESTRICT, então ' +
            'isso não deveria ser possível.',
        );
      }

      const operations = await this.operations.find({
        where: { userId, assetId: pair.assetId, custodianId: pair.custodianId },
      });
      const position = new PortfolioPosition(
        asset,
        custodian,
        calculatePosition(operations),
        quotes.get(asset.ticker.toUpperCase()) ?? null,
      );
      if (includeZero || position.quantity.greaterThan(0)) {
        positions.push(position);
      }
    }

    return positions;
  }
}
