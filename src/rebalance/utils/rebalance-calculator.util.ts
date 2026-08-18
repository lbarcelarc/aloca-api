import Decimal from 'decimal.js';

export interface TargetBucket {
  targetId: string;
  targetPercentage: Decimal;
  currentValue: Decimal;
}

export interface BucketResult {
  targetId: string;
  targetPercentage: Decimal;
  currentValue: Decimal;
  targetValue: Decimal;
  /** targetValue - currentValue. Pode ser negativo (posição acima do alvo). */
  gap: Decimal;
  /** Quanto do aporte destinar a este bucket. Sempre 0 quando gap < 0 — nunca soma em cima de quem já está acima do alvo. */
  suggestedAmount: Decimal;
  isConcentrationAlert: boolean;
  /** % acima do alvo, preenchido só quando isConcentrationAlert é true. */
  excessPercentage: Decimal | null;
}

export interface RebalanceCalculation {
  newTotalPatrimony: Decimal;
  totalAllocatedTargetPercentage: Decimal;
  unallocatedAmount: Decimal;
  buckets: BucketResult[];
}

/**
 * Motor puro de rebalanceamento: soma o aporte ao patrimônio atual, calcula
 * o valor-alvo de cada bucket sobre o NOVO total, e distribui o aporte:
 *
 * - Se sobra dinheiro depois de fechar todos os gaps positivos (ou não há
 *   gap nenhum): o restante é distribuído proporcional ao PESO-ALVO de cada
 *   bucket (inclusive os que já estão exatamente no alvo).
 * - Se o aporte não fecha todos os gaps: distribuído proporcional ao
 *   TAMANHO DO GAP de cada bucket — todos convergem ao mesmo ritmo relativo,
 *   em vez de zerar o maior e deixar os outros parados.
 * - Buckets acima do alvo nunca recebem sugestão (nunca vendemos); se o
 *   excesso passar do threshold, viram alerta de concentração.
 */
export function computeRebalance(
  currentTotalPatrimony: Decimal,
  contributionAmount: Decimal,
  concentrationThresholdPercentage: Decimal,
  targets: TargetBucket[],
): RebalanceCalculation {
  const newTotalPatrimony = currentTotalPatrimony.plus(contributionAmount);
  const totalAllocatedTargetPercentage = targets.reduce(
    (acc, t) => acc.plus(t.targetPercentage),
    new Decimal(0),
  );
  const allocatableAmount = totalAllocatedTargetPercentage.isZero()
    ? new Decimal(0)
    : contributionAmount.times(totalAllocatedTargetPercentage).dividedBy(100);
  const unallocatedAmount = contributionAmount.minus(allocatableAmount);

  const withGap = targets.map((t) => {
    const targetValue = newTotalPatrimony
      .times(t.targetPercentage)
      .dividedBy(100);
    const gap = targetValue.minus(t.currentValue);
    return { ...t, targetValue, gap };
  });

  const positiveGaps = withGap.filter((t) => t.gap.greaterThan(0));
  const sumPositiveGaps = positiveGaps.reduce(
    (acc, t) => acc.plus(t.gap),
    new Decimal(0),
  );
  const gapsFitInContribution =
    sumPositiveGaps.lessThanOrEqualTo(allocatableAmount);
  const leftoverAfterGaps = allocatableAmount.minus(sumPositiveGaps);

  const buckets: BucketResult[] = withGap.map((t) => {
    let suggestedAmount = new Decimal(0);
    let isConcentrationAlert = false;
    let excessPercentage: Decimal | null = null;

    if (t.gap.greaterThan(0)) {
      if (gapsFitInContribution) {
        // fecha o gap inteiro + fatia proporcional do que sobrou
        const extra = totalAllocatedTargetPercentage.isZero()
          ? new Decimal(0)
          : leftoverAfterGaps
              .times(t.targetPercentage)
              .dividedBy(totalAllocatedTargetPercentage);
        suggestedAmount = t.gap.plus(extra);
      } else {
        // aporte insuficiente: proporcional ao tamanho do gap
        suggestedAmount = sumPositiveGaps.isZero()
          ? new Decimal(0)
          : allocatableAmount.times(t.gap).dividedBy(sumPositiveGaps);
      }
    } else if (t.gap.isZero()) {
      // já no alvo: só recebe fatia do que sobrou depois de fechar os gaps
      if (gapsFitInContribution) {
        suggestedAmount = totalAllocatedTargetPercentage.isZero()
          ? new Decimal(0)
          : leftoverAfterGaps
              .times(t.targetPercentage)
              .dividedBy(totalAllocatedTargetPercentage);
      }
    } else {
      // acima do alvo: nunca recebe sugestão; pode virar alerta
      const excess = t.currentValue
        .minus(t.targetValue)
        .dividedBy(t.targetValue)
        .times(100);
      if (excess.greaterThanOrEqualTo(concentrationThresholdPercentage)) {
        isConcentrationAlert = true;
        excessPercentage = excess;
      }
    }

    return {
      targetId: t.targetId,
      targetPercentage: t.targetPercentage,
      currentValue: t.currentValue,
      targetValue: t.targetValue,
      gap: t.gap,
      suggestedAmount,
      isConcentrationAlert,
      excessPercentage,
    };
  });

  return {
    newTotalPatrimony,
    totalAllocatedTargetPercentage,
    unallocatedAmount,
    buckets,
  };
}
