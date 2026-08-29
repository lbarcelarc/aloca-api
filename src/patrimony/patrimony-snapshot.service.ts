import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, MoreThan, MoreThanOrEqual, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  PatrimonyBasis,
  SnapshotPriceSource,
  PatrimonySnapshot,
  SnapshotValuation,
} from './entities/patrimony-snapshot.entity';
import { PatrimonyService } from './patrimony.service';
import {
  BackfillResult,
  CaptureSnapshotDto,
  CaptureSnapshotResult,
  FindSnapshotsQueryDto,
  PatrimonySnapshotPoint,
  RemoveSnapshotResult,
  SnapshotClassValue,
  SnapshotComposition,
} from './dto/snapshot.dto';
import {
  firstDayOf,
  isClosedMonth,
  lastDayOf,
  monthsBetween,
  previousMonthOf,
} from './utils/month.util';

/**
 * O rótulo de cada base, que viaja no payload.
 *
 * Snapshot a custo NÃO responde "quanto meu patrimônio rendeu" — responde
 * "quanto eu aportei ao longo do tempo". As duas perguntas são úteis e
 * não são a mesma, e um gráfico rotulado errado responde a segunda
 * achando que respondeu a primeira.
 */
export const BASIS_LABELS: Record<
  PatrimonyBasis,
  { answers: string; doesNotAnswer: string }
> = {
  [PatrimonyBasis.COST]: {
    answers: 'Quanto eu aportei ao longo do tempo',
    doesNotAnswer:
      'Quanto meu patrimônio rendeu — isso exige preço de mercado (basis ' +
      'MARKET), que só existe a partir do primeiro fechamento capturado',
  },
  [PatrimonyBasis.MARKET]: {
    answers:
      'Quanto meu patrimônio valia no fechamento do mês — ações a preço de ' +
      'mercado, renda fixa a modelo',
    doesNotAnswer:
      'Quanto eu aportei (para isso, a série a custo, basis COST) e nada ' +
      'antes do primeiro fechamento capturado: não há backfill de MARKET',
  },
};

const ALL_CLASSES = [
  AssetClass.ACAO,
  AssetClass.BDR,
  AssetClass.CRIPTO,
  AssetClass.RENDA_FIXA,
];

@Injectable()
export class PatrimonySnapshotService {
  constructor(
    @InjectRepository(PatrimonySnapshot)
    private readonly snapshots: Repository<PatrimonySnapshot>,
    private readonly patrimony: PatrimonyService,
  ) {}

  /**
   * Grava (ou regrava) o snapshot de um mês fechado.
   *
   * IDEMPOTENTE, e o comportamento da segunda gravação depende da
   * NATUREZA do dado:
   *
   * - **COST recalcula.** É derivado do ledger, e o ledger do passado
   *   muda (import retroativo, evento corporativo lançado depois). Se o
   *   snapshot ficasse congelado, ele passaria a discordar do que o
   *   próprio sistema diz sobre aquele mês — e ninguém saberia qual dos
   *   dois está certo. Quando o valor muda, a resposta DIZ que mudou e
   *   qual era o anterior.
   * - **MARKET será imutável** quando existir: preço de mercado de uma
   *   data passada não é reproduzível, então a primeira gravação vence.
   *   Recalcular ali seria inventar um número novo com cara de histórico.
   */
  async capture(
    userId: number,
    dto: CaptureSnapshotDto,
    now = new Date(),
  ): Promise<CaptureSnapshotResult> {
    const basis = dto.basis ?? PatrimonyBasis.COST;

    const month = dto.month ? firstDayOf(dto.month) : previousMonthOf(now);
    this.assertBasisAllowed(basis, month, now, 'capture');
    if (!isClosedMonth(month, now)) {
      throw new BadRequestException(
        `O mês ${month.slice(0, 7)} ainda não fechou. Snapshot de mês em ` +
          'aberto mudaria a cada operação nova, e a série existe justamente ' +
          'para ter pontos estáveis. Espere o mês virar.',
      );
    }

    return this.captureMonth(userId, month, basis, now);
  }

  /**
   * Gera os snapshots de TODOS os meses fechados desde a primeira
   * movimentação.
   *
   * Existe porque a série a custo é RECONSTRUÍVEL: o ledger tem todas as
   * datas, e o patrimônio a custo numa data passada é função dele. Duas
   * consequências práticas — dá para ter a série inteira de um histórico
   * importado hoje, e o disparo mensal NÃO precisa ser confiável: se
   * falhar por três meses, isto recompõe.
   *
   * O que NÃO é reconstruível é `MARKET`, e é exatamente por isso que a
   * distinção precisa existir desde a primeira linha.
   */
  async backfill(
    userId: number,
    basis: PatrimonyBasis = PatrimonyBasis.COST,
    now = new Date(),
  ): Promise<BackfillResult> {
    this.assertBasisAllowed(basis, previousMonthOf(now), now, 'backfill');

    const first = await this.patrimony.getFirstMovementDate(userId);
    const lastClosed = previousMonthOf(now);

    if (!first || firstDayOf(first) > lastClosed) {
      return {
        monthsCaptured: 0,
        monthsRecalculated: 0,
        from: null,
        to: null,
        snapshots: [],
      };
    }

    const months = monthsBetween(first, lastClosed);
    const results: CaptureSnapshotResult[] = [];
    for (const month of months) {
      results.push(await this.captureMonth(userId, month, basis, now));
    }

    return {
      monthsCaptured: results.length,
      monthsRecalculated: results.filter((r) => r.recalculated).length,
      from: months[0],
      to: months[months.length - 1],
      snapshots: results.map((r) => r.snapshot),
    };
  }

  async findSeries(
    userId: number,
    query: FindSnapshotsQueryDto,
  ): Promise<PatrimonySnapshotPoint[]> {
    const basis = query.basis ?? PatrimonyBasis.COST;
    const where = {
      userId,
      basis,
      ...(query.from || query.to
        ? {
            referenceMonth: Between(
              query.from ? firstDayOf(query.from) : '0001-01-01',
              query.to ? firstDayOf(query.to) : '9999-12-01',
            ),
          }
        : {}),
    };

    const rows = await this.snapshots.find({
      where,
      order: { referenceMonth: 'ASC', assetClass: 'ASC' },
    });

    const byMonth = new Map<string, PatrimonySnapshot[]>();
    for (const row of rows) {
      const month = this.toIsoDate(row.referenceMonth);
      byMonth.set(month, [...(byMonth.get(month) ?? []), row]);
    }

    return [...byMonth.entries()].map(([month, monthRows]) =>
      this.toPoint(month, basis, monthRows),
    );
  }

  /**
   * Remove o ponto de um mês de uma série.
   *
   * ---
   * POR QUE ESTA ROTA PRECISA EXISTIR
   *
   * O 409 de `captureMonth` manda "apague a linha antes de capturar de
   * novo" desde que MARKET virou imutável — e não havia como apagar linha
   * nenhuma. Era instrução impossível: um ponto MARKET gravado errado (mês
   * capturado com preço de duas semanas depois, ledger que ainda não tinha
   * a operação retroativa) ficava permanente, e a série carregava o número
   * errado para sempre com o gráfico desenhando normalmente.
   *
   * A imutabilidade de MARKET é sobre REGRAVAR — pôr a foto de hoje no
   * lugar do histórico, em silêncio. Não é sobre ser impossível descartar
   * um ponto sabidamente errado. Um ponto errado é pior que ponto nenhum:
   * ponto nenhum aparece como série mais curta, que é honesto.
   *
   * ---
   * REMOVER MARKET COSTUMA SER PERDA DEFINITIVA, E A RESPOSTA DIZ ISSO
   *
   * COST se reconstrói do ledger. MARKET só é recapturável enquanto o mês
   * for o que acabou de fechar; passado isso, não há backfill e o preço
   * daquele fechamento não volta. A rota NÃO recusa por causa disso — quem
   * pede a remoção já sabe que o número está errado —, mas a consequência
   * sai escrita no payload em vez de ficar implícita.
   */
  async remove(
    userId: number,
    month: string,
    basis: PatrimonyBasis = PatrimonyBasis.COST,
    now = new Date(),
  ): Promise<RemoveSnapshotResult> {
    const referenceMonth = firstDayOf(month);

    const rows = await this.snapshots.find({
      where: { userId, referenceMonth, basis },
      order: { assetClass: 'ASC' },
    });

    // 404, e não 204 idempotente: quem apaga um ponto está corrigindo um
    // número errado que viu na tela, e "não havia nada aqui" quase sempre
    // significa mês ou base trocados. Responder "pronto, removido" sobre
    // um mês que nunca teve linha deixaria o ponto errado no lugar, com
    // quem pediu convencido de que já resolveu.
    if (rows.length === 0) {
      throw new NotFoundException(
        `Não há snapshot ${basis} de ${referenceMonth.slice(0, 7)} para ` +
          'remover. Confira o mês e a base da série que você quis apagar.',
      );
    }

    const removed = this.toPoint(referenceMonth, basis, rows);
    const recapturable =
      basis === PatrimonyBasis.COST || referenceMonth === previousMonthOf(now);

    // Escrita pela entity carregada, nunca `delete({ ... })` por critério.
    await this.snapshots.remove(rows);

    return {
      removed,
      rowsRemoved: rows.length,
      recapturable,
      consequence: recapturable
        ? basis === PatrimonyBasis.COST
          ? 'Este ponto é reconstruível: ele é função do ledger, e ' +
            'reconstruir a série de patrimônio o traz de volta com o valor ' +
            'que o ledger disser hoje.'
          : 'Este ponto ainda pode ser capturado de novo, porque é o mês ' +
            'que acabou de fechar. Depois que o mês seguinte fechar, ele ' +
            'deixa de ser recuperável.'
        : 'Este ponto NÃO pode ser recapturado: a série a mercado só é ' +
          'capturável no mês que acabou de fechar, porque o sistema conhece ' +
          'apenas o preço de hoje. O valor removido está nesta resposta, e ' +
          'é o único registro dele que resta.',
    };
  }

  private async captureMonth(
    userId: number,
    month: string,
    basis: PatrimonyBasis,
    now: Date,
  ): Promise<CaptureSnapshotResult> {
    const cutoff = lastDayOf(month);
    // A composição segue o BASIS. Usar a de custo para uma linha marcada
    // como MARKET gravaria um número que contradiz o próprio rótulo — e o
    // rótulo é a única coisa que separa as duas séries depois.
    const composition =
      basis === PatrimonyBasis.MARKET
        ? await this.patrimony.getMarketCompositionAt(userId, cutoff)
        : await this.patrimony.getCostCompositionAt(userId, cutoff);

    const existing = await this.snapshots.find({
      where: { userId, referenceMonth: month, basis },
    });

    // MARKET é IMUTÁVEL, e a assimetria com COST é a decisão registrada no
    // Bloco 3e. Em COST o valor é RECALCULADO porque o passado muda
    // (importação retroativa, evento corporativo lançado depois) e um
    // ponto congelado passaria a discordar do próprio sistema. Em MARKET
    // não há o que recalcular: o preço daquele fechamento não é
    // reproduzível, e regravar com o preço de hoje apagaria o número que
    // valia na data e poria outro no lugar, sem nada acusando.
    if (basis === PatrimonyBasis.MARKET && existing.length > 0) {
      throw new ConflictException(
        `O snapshot MARKET de ${month.slice(0, 7)} já foi capturado e é ` +
          'imutável: o preço daquele fechamento não é reproduzível, e ' +
          'regravar com o preço de hoje trocaria o histórico por uma foto ' +
          'de agora. Para corrigir, apague a linha antes de capturar de novo.',
      );
    }
    const previousTotal = existing.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );

    // Este caminho é a CAPTURA a preço corrente, e continua sendo — a
    // reconstrução a partir da série histórica é outro caminho, e a linha
    // precisa dizer qual dos dois a escreveu. Ver `SnapshotPriceSource`.
    const priceSource =
      basis === PatrimonyBasis.MARKET ? SnapshotPriceSource.CAPTURE : null;

    const rows = ALL_CLASSES.map((assetClass) => {
      const entry = composition.byClass[assetClass];
      const found = existing.find((row) => row.assetClass === assetClass);
      if (found) {
        found.value = entry.value;
        found.valuation = entry.valuation;
        found.pricedPositions = entry.pricedPositions;
        found.positionsAtCost = entry.positionsAtCost;
        found.priceAsOf = composition.oldestPriceAsOf;
        found.priceSource = priceSource;
        found.capturedAt = now;
        return found;
      }
      return this.snapshots.create({
        userId,
        referenceMonth: month,
        basis,
        assetClass,
        value: entry.value,
        valuation: entry.valuation,
        pricedPositions: entry.pricedPositions,
        positionsAtCost: entry.positionsAtCost,
        priceAsOf: composition.oldestPriceAsOf,
        priceSource,
        capturedAt: now,
      });
    });

    const total = rows.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );
    const created = existing.length === 0;
    const recalculated = !created && !total.equals(previousTotal);

    // Escrita pela entity carregada, nunca por critério.
    const saved = await this.snapshots.save(rows);

    return {
      snapshot: this.toPoint(month, basis, saved),
      created,
      recalculated,
      ...(recalculated ? { previousTotal } : {}),
      ...(recalculated
        ? await this.staleMonthsWarning(userId, month, basis)
        : {}),
    };
  }

  /**
   * Uma operação retroativa entra na base de custo de TODOS os meses
   * seguintes, não só do mês dela. Regravar só o mês alvo conserta um
   * ponto e deixa os posteriores mentindo — divergência silenciosa entre
   * pontos da MESMA série, que é o pior lugar para ela estar, porque o
   * gráfico continua desenhando normalmente.
   *
   * Não regrava sozinho, de propósito: o backfill percorre todos os meses
   * e é decisão de quem chamou. Mas o aviso não é opcional.
   */
  /**
   * Aviso de série obsoleta para quem MEXEU NO LEDGER fora do snapshot —
   * hoje, a edição de operação (`PATCH /operations/:id`).
   *
   * A diferença para o `staleMonthsWarning` interno é o limite: lá o mês
   * alvo acabou de ser regravado, então só os POSTERIORES ficaram velhos
   * (`MoreThan`); aqui não se regravou nada, então o mês da operação
   * também está velho (`MoreThanOrEqual`). Um `MoreThan` copiado sem
   * pensar deixaria justamente o ponto mais óbvio de fora.
   *
   * Vale para as duas bases: quando o MARKET existir, uma operação
   * retroativa muda a quantidade em custódia e portanto o valor a mercado
   * daquele mês também.
   */
  async ledgerChangeWarning(
    userId: number,
    fromMonth: string,
  ): Promise<string | undefined> {
    const affected = await this.snapshots.find({
      where: { userId, referenceMonth: MoreThanOrEqual(fromMonth) },
    });
    const months = new Set(
      affected.map((row) => this.toIsoDate(row.referenceMonth)),
    );
    if (months.size === 0) return undefined;

    return (
      `A série de patrimônio tem ${months.size} mês(es) com snapshot em ` +
      `${fromMonth.slice(0, 7)} ou depois, e todos passaram a divergir do ` +
      'ledger: a operação editada entra na base de custo do mês dela e de ' +
      'todos os seguintes. Reconstrua a série de patrimônio para regravar ' +
      'todos os meses de uma vez.'
    );
  }

  private async staleMonthsWarning(
    userId: number,
    month: string,
    basis: PatrimonyBasis,
  ): Promise<{ staleMonthsWarning?: string }> {
    const later = await this.snapshots.find({
      where: { userId, basis, referenceMonth: MoreThan(month) },
    });
    const months = new Set(
      later.map((row) => this.toIsoDate(row.referenceMonth)),
    );
    if (months.size === 0) return {};

    return {
      staleMonthsWarning:
        `O ledger de ${month.slice(0, 7)} mudou, então os ${months.size} ` +
        'mês(es) seguintes que já têm snapshot também estão ' +
        'desatualizados: a operação retroativa entra na base de custo ' +
        'deles também. Reconstrua a série de patrimônio para regravar ' +
        'todos os meses de uma vez.',
    };
  }

  private toPoint(
    month: string,
    basis: PatrimonyBasis,
    rows: PatrimonySnapshot[],
  ): PatrimonySnapshotPoint {
    const point = new PatrimonySnapshotPoint();
    point.referenceMonth = month;
    point.basis = basis;
    point.answers = BASIS_LABELS[basis].answers;
    point.cutoffDate = lastDayOf(month);
    point.total = rows.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );
    point.byClass = rows.map((row) => {
      const entry = new SnapshotClassValue();
      entry.assetClass = row.assetClass;
      entry.value = row.value;
      entry.valuation = row.valuation ?? SnapshotValuation.COST;
      entry.pricedPositions = row.pricedPositions ?? 0;
      entry.positionsAtCost = row.positionsAtCost ?? 0;
      return entry;
    });
    point.composition = this.compositionOf(rows);
    // DERIVADO da linha, não constante: um ponto inteiramente cotado e um
    // com metade a custo diziam exatamente a mesma frase, e a segunda era
    // falsa por omissão.
    point.doesNotAnswer = this.doesNotAnswerFor(basis, point.composition);
    point.capturedAt = rows[0]?.capturedAt;
    return point;
  }

  /** A composição do ponto, somada das linhas por classe. */
  private compositionOf(rows: PatrimonySnapshot[]): SnapshotComposition {
    const composition = new SnapshotComposition();
    composition.pricedPositions = rows.reduce(
      (acc, row) => acc + (row.pricedPositions ?? 0),
      0,
    );
    composition.positionsAtCost = rows.reduce(
      (acc, row) => acc + (row.positionsAtCost ?? 0),
      0,
    );

    const dates = rows
      .map((row) => row.priceAsOf)
      .filter((date): date is string => Boolean(date))
      .map((date) => this.toIsoDate(date));
    composition.priceAsOf = dates.length === 0 ? null : dates.sort()[0];

    const labels = new Set(
      rows
        .filter((row) => !row.value.isZero())
        .map((row) => row.valuation ?? SnapshotValuation.COST),
    );
    // Classe zerada NÃO entra no rótulo do ponto: uma carteira só de ações
    // cotadas tem três linhas em zero marcadas COST, e deixá-las contar
    // faria todo ponto sair MISTA — o rótulo perderia o sentido justamente
    // no caso limpo.
    composition.valuation =
      labels.size === 0
        ? SnapshotValuation.COST
        : labels.size === 1
          ? [...labels][0]
          : SnapshotValuation.MISTA;

    return composition;
  }

  /**
   * A frase do que o ponto NÃO responde, montada do que de fato entrou
   * nele.
   *
   * Era constante de `BASIS_LABELS`, e a constante mentia por omissão: um
   * ponto MARKET com metade das posições a custo dizia a mesma coisa que
   * um inteiramente cotado. O rótulo viaja com o dado justamente para não
   * precisar ser inferido — e um rótulo que não muda quando o dado muda
   * não está viajando com nada.
   */
  private doesNotAnswerFor(
    basis: PatrimonyBasis,
    composition: SnapshotComposition,
  ): string {
    if (basis === PatrimonyBasis.COST) {
      return BASIS_LABELS[basis].doesNotAnswer;
    }

    const parts = [BASIS_LABELS[basis].doesNotAnswer];

    if (composition.positionsAtCost > 0) {
      parts.push(
        `${composition.positionsAtCost} posição(ões) sem cotação entrou(aram) ` +
          'pelo CUSTO, então esta parte do total não é preço de mercado',
      );
    }
    if (composition.priceAsOf) {
      parts.push(
        `o preço mais antigo usado é de ${composition.priceAsOf}, que pode ` +
          'não ser o do fechamento do mês',
      );
    }

    return parts.join('; ') + '.';
  }

  /**
   * `MARKET` está no enum e na unique desde a primeira migration, mas
   * gravar uma série a mercado sem cotação seria inventar número. Recusa
   * explícita, com a razão — não silêncio, e não um COST disfarçado.
   */
  /**
   * `MARKET` só pode gravar o mês que ACABOU de fechar, e o backfill é
   * COST para sempre.
   *
   * A razão é a mesma que fez o campo `basis` nascer no Bloco 3e: preço de
   * mercado de uma data passada é IRREPRODUZÍVEL. O sistema conhece o
   * preço de HOJE; gravar com ele o mês de março de dois anos atrás seria
   * inventar histórico com cara de histórico — o pior tipo de dado.
   *
   * O custo assumido, e ele precisa estar dito em vez de escondido: **a
   * série MARKET começa vazia e por meses será mais pobre que a COST**,
   * que tem o ledger inteiro atrás dela. Um gráfico com uma linha longa e
   * outra curta não é defeito: é a diferença entre o que dá para
   * reconstruir e o que só dá para capturar.
   */
  private assertBasisAllowed(
    basis: PatrimonyBasis,
    month: string,
    now: Date,
    context: 'capture' | 'backfill',
  ): void {
    if (basis !== PatrimonyBasis.MARKET) return;

    if (context === 'backfill') {
      throw new BadRequestException(
        'Não existe backfill de MARKET, e não é limitação temporária: o ' +
          'sistema só conhece o preço de HOJE, e usá-lo para meses passados ' +
          'inventaria histórico. A série a mercado começa no primeiro ' +
          'fechamento capturado e vai crescendo — por um tempo ela será mais ' +
          'curta que a série a custo, que é reconstruível do ledger.',
      );
    }

    if (month !== previousMonthOf(now)) {
      throw new BadRequestException(
        `Snapshot MARKET só pode ser gravado para ${previousMonthOf(now).slice(0, 7)}, ` +
          `o mês que acabou de fechar — foi pedido ${month.slice(0, 7)}. O ` +
          'preço disponível é o de hoje, e aplicá-lo a um mês mais antigo ' +
          'gravaria um número que nunca existiu naquela data.',
      );
    }
  }

  /** A coluna é `date`; conforme o driver, volta string ou Date. */
  private toIsoDate(value: string | Date): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value);
  }
}
