import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, MoreThan, MoreThanOrEqual, Repository } from 'typeorm';
import Decimal from 'decimal.js';
import { AssetClass } from '../assets/entities/asset.entity';
import {
  PatrimonyBasis,
  PatrimonySnapshot,
} from './entities/patrimony-snapshot.entity';
import { PatrimonyService } from './patrimony.service';
import {
  BackfillResult,
  CaptureSnapshotDto,
  CaptureSnapshotResult,
  FindSnapshotsQueryDto,
  PatrimonySnapshotPoint,
  SnapshotClassValue,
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
      'MARKET), que o sistema ainda não tem',
  },
  [PatrimonyBasis.MARKET]: {
    answers: 'Quanto meu patrimônio vale, a preço de mercado',
    doesNotAnswer:
      'Quanto eu aportei — para isso, a série a custo (basis COST)',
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
    this.assertBasisAvailable(basis);

    const month = dto.month ? firstDayOf(dto.month) : previousMonthOf(now);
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
    this.assertBasisAvailable(basis);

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

  private async captureMonth(
    userId: number,
    month: string,
    basis: PatrimonyBasis,
    now: Date,
  ): Promise<CaptureSnapshotResult> {
    const cutoff = lastDayOf(month);
    const composition = await this.patrimony.getCostCompositionAt(
      userId,
      cutoff,
    );

    const existing = await this.snapshots.find({
      where: { userId, referenceMonth: month, basis },
    });
    const previousTotal = existing.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );

    const rows = ALL_CLASSES.map((assetClass) => {
      const value = composition[assetClass];
      const found = existing.find((row) => row.assetClass === assetClass);
      if (found) {
        found.value = value;
        found.capturedAt = now;
        return found;
      }
      return this.snapshots.create({
        userId,
        referenceMonth: month,
        basis,
        assetClass,
        value,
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
      'todos os seguintes. Rode POST /patrimony/snapshots/backfill para ' +
      'regravar a série inteira.'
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
        'deles também. Rode POST /patrimony/snapshots/backfill para ' +
        'regravar a série inteira.',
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
    point.doesNotAnswer = BASIS_LABELS[basis].doesNotAnswer;
    point.cutoffDate = lastDayOf(month);
    point.total = rows.reduce(
      (acc, row) => acc.plus(row.value),
      new Decimal(0),
    );
    point.byClass = rows.map((row) => {
      const entry = new SnapshotClassValue();
      entry.assetClass = row.assetClass;
      entry.value = row.value;
      return entry;
    });
    point.capturedAt = rows[0]?.capturedAt;
    return point;
  }

  /**
   * `MARKET` está no enum e na unique desde a primeira migration, mas
   * gravar uma série a mercado sem cotação seria inventar número. Recusa
   * explícita, com a razão — não silêncio, e não um COST disfarçado.
   */
  private assertBasisAvailable(basis: PatrimonyBasis): void {
    if (basis === PatrimonyBasis.MARKET) {
      throw new BadRequestException(
        'Snapshot a preço de mercado ainda não é possível: não existe ' +
          'cotação no sistema. O valor de basis existe desde já para que a ' +
          'série a custo nunca seja confundida com uma série a mercado, e ' +
          'para que as duas possam conviver quando o market-data existir.',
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
