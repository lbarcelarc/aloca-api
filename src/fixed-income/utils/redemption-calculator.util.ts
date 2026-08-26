import Decimal from 'decimal.js';
import {
  FixedIncomePaperType,
  FixedIncomeRateMode,
} from '../entities/fixed-income-application.entity';
import { daysElapsed as calculateDaysElapsed } from './days-elapsed.util';
import { iofRateForDays } from './iof-table.util';
import { irRateForDays } from './ir-table.util';
import { SeriesCoverage } from '../../market-data/market-data.types';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';

/**
 * De onde vem o fator de rendimento — as duas formas de contrato que
 * convivem em definitivo.
 *
 * Em `INDEXED` o fator chega PRONTO, calculado sobre a série real pelo
 * `CdiSeriesService`. Este módulo continua puro: não sabe o que é CDI, não
 * faz HTTP e não lê banco. Foi o que permitiu manter os testes da tabela
 * de IOF e IR intocados.
 */
export type RedemptionYield =
  | { mode: FixedIncomeRateMode.RESOLVED; contractedRate: Decimal }
  | {
      mode: FixedIncomeRateMode.INDEXED;
      growthFactor: Decimal;
      coverage: SeriesCoverage;
    };

export interface RedemptionInput {
  paperType: FixedIncomePaperType;
  principal: Decimal;
  applicationDate: string;
  redemptionDate: string;
  yieldSpec: RedemptionYield;
}

/**
 * Classe (e não interface) porque a escala de saída é declarada por
 * propriedade e o interceptor só a enxerga em instância — ver
 * common/serialization/response-scale.decorator.ts. Valores em dinheiro saem
 * com 2 casas, iguais às colunas que os recebem no resgate efetivo; as
 * ALÍQUOTAS (iofRate, irRate) saem com 2 casas por serem percentuais.
 *
 * ---
 * AS DUAS CONTAGENS DE DIAS, LADO A LADO
 *
 * `daysElapsed` são dias CORRIDOS e `businessDays` são dias ÚTEIS, e o
 * mesmo resgate usa os dois ao mesmo tempo:
 *
 * - o RENDIMENTO indexado acresce por dia útil, porque o CDI só é
 *   publicado em dia de pregão (base 252);
 * - IOF e IR são tabelas por dias CORRIDOS desde a aplicação (Decreto
 *   6.306/2007 e a regressiva do IR), e não têm nada com pregão.
 *
 * Elas aparecem juntas na resposta de propósito. É aqui que o cálculo
 * quebra se alguém trocar uma pela outra — um CDB de 200 dias corridos
 * tem ~136 dias úteis, e usar 136 na tabela do IR mudaria a alíquota de
 * 20% para 22,5% sem que nenhum total anual denunciasse.
 *
 * `businessDays` e `coverage` são null em `RESOLVED`: não há série, e
 * inventar 0 ali diria "nenhum dia útil", que é outra coisa.
 */
export class RedemptionResult {
  daysElapsed: number;

  businessDays: number | null;

  @ResponseScale(MONEY_SCALE)
  grossYield: Decimal;

  @ResponseScale(MONEY_SCALE)
  grossValue: Decimal;

  @ResponseScale(MONEY_SCALE)
  iofRate: Decimal;

  @ResponseScale(MONEY_SCALE)
  iofWithheld: Decimal;

  @ResponseScale(MONEY_SCALE)
  irRate: Decimal;

  @ResponseScale(MONEY_SCALE)
  irWithheld: Decimal;

  @ResponseScale(MONEY_SCALE)
  netValue: Decimal;

  /** Até onde a série do indexador alcançou. Null em taxa já resolvida. */
  coverage: SeriesCoverage | null;

  constructor(fields: {
    daysElapsed: number;
    businessDays: number | null;
    grossYield: Decimal;
    grossValue: Decimal;
    iofRate: Decimal;
    iofWithheld: Decimal;
    irRate: Decimal;
    irWithheld: Decimal;
    netValue: Decimal;
    coverage: SeriesCoverage | null;
  }) {
    Object.assign(this, fields);
  }
}

const DAYS_IN_YEAR = new Decimal(365);
const TAX_EXEMPT_PAPER_TYPES = [
  FixedIncomePaperType.LCI,
  FixedIncomePaperType.LCA,
];

/**
 * Calcula o resgate de uma aplicação de renda fixa: rendimento bruto ->
 * IOF regressivo (só CDB, só dentro de 30 dias) -> base do IR (rendimento
 * já líquido de IOF) -> IR pela tabela regressiva -> valor líquido final.
 * LCI/LCA são isentas de IOF e IR.
 *
 * O rendimento bruto tem duas origens possíveis e um só caminho daqui
 * para baixo: em `RESOLVED`, juros compostos da taxa efetiva sobre dias
 * corridos/365; em `INDEXED`, o produtório da série já pronto. Depois do
 * fator, o cálculo é idêntico — é o que garante que a apuração de imposto
 * não dependa de como a taxa foi conhecida.
 */
export function calculateRedemption(input: RedemptionInput): RedemptionResult {
  const days = calculateDaysElapsed(
    input.applicationDate,
    input.redemptionDate,
  );

  const { growthFactor, businessDays, coverage } = resolveGrowth(
    input.yieldSpec,
    days,
  );

  const grossYield = input.principal.times(growthFactor.minus(1));
  const grossValue = input.principal.plus(grossYield);

  if (TAX_EXEMPT_PAPER_TYPES.includes(input.paperType)) {
    return new RedemptionResult({
      daysElapsed: days,
      businessDays,
      grossYield,
      grossValue,
      iofRate: new Decimal(0),
      iofWithheld: new Decimal(0),
      irRate: new Decimal(0),
      irWithheld: new Decimal(0),
      netValue: grossValue,
      coverage,
    });
  }

  // Dias CORRIDOS nas duas tabelas, inclusive quando o rendimento veio de
  // dias úteis. Ver o docblock de RedemptionResult.
  const iofRate = iofRateForDays(days);
  const iofWithheld = grossYield.times(iofRate).dividedBy(100);

  const yieldNetOfIof = grossYield.minus(iofWithheld);

  const irRate = irRateForDays(days);
  const irWithheld = yieldNetOfIof.times(irRate).dividedBy(100);

  const netValue = grossValue.minus(iofWithheld).minus(irWithheld);

  return new RedemptionResult({
    daysElapsed: days,
    businessDays,
    grossYield,
    grossValue,
    iofRate,
    iofWithheld,
    irRate,
    irWithheld,
    netValue,
    coverage,
  });
}

function resolveGrowth(
  yieldSpec: RedemptionYield,
  days: number,
): {
  growthFactor: Decimal;
  businessDays: number | null;
  coverage: SeriesCoverage | null;
} {
  if (yieldSpec.mode === FixedIncomeRateMode.INDEXED) {
    return {
      growthFactor: yieldSpec.growthFactor,
      businessDays: yieldSpec.coverage.businessDays,
      coverage: yieldSpec.coverage,
    };
  }

  return {
    growthFactor: new Decimal(1)
      .plus(yieldSpec.contractedRate.dividedBy(100))
      .pow(new Decimal(days).dividedBy(DAYS_IN_YEAR)),
    businessDays: null,
    coverage: null,
  };
}
