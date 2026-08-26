import Decimal from 'decimal.js';
import { calculateRedemption } from './redemption-calculator.util';
import {
  FixedIncomePaperType,
  FixedIncomeRateMode,
} from '../entities/fixed-income-application.entity';
import { compoundFactor } from '../../market-data/utils/compound-factor.util';
import { cdiFixture } from '../../market-data/cdi-series.fixture';
import { MarketIndexType } from '../../market-data/entities/index-rate.entity';
import { SeriesCoverage } from '../../market-data/market-data.types';

function coverageOf(businessDays: number, complete = true): SeriesCoverage {
  return {
    indexType: MarketIndexType.CDI,
    from: '2026-01-02',
    through: '2026-07-20',
    coveredThrough: complete ? '2026-07-20' : '2026-07-17',
    complete,
    businessDays,
    source: 'BCB_SGS_12',
    note: 'fixture',
  };
}

const dec = (v: string) => new Decimal(v);

describe('calculateRedemption', () => {
  it('CDB resgatado após 800 dias: sem IOF, IR de 15% (acima de 720 dias)', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('10000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('13.65'),
      },
      applicationDate: '2024-01-01',
      redemptionDate: '2026-03-11', // 800 dias corridos
    });

    expect(result.daysElapsed).toBe(800);
    expect(result.iofRate.toFixed(2)).toBe('0.00');
    expect(result.iofWithheld.toFixed(2)).toBe('0.00');
    expect(result.irRate.toFixed(2)).toBe('15.00');

    // rendimento bruto = 10000 * ((1.1365)^(800/365) - 1)
    const expectedGrossYield = dec('10000').times(
      dec('1.1365').pow(dec('800').dividedBy(365)).minus(1),
    );
    expect(result.grossYield.toFixed(2)).toBe(expectedGrossYield.toFixed(2));

    const expectedIr = expectedGrossYield.times('0.15');
    expect(result.irWithheld.toFixed(2)).toBe(expectedIr.toFixed(2));
    expect(result.netValue.toFixed(2)).toBe(
      dec('10000').plus(expectedGrossYield).minus(expectedIr).toFixed(2),
    );
  });

  it('CDB resgatado no dia 10: IOF alto (66%) + IR 22.5% sobre o rendimento já líquido de IOF', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('10000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('13.65'),
      },
      applicationDate: '2026-01-01',
      redemptionDate: '2026-01-11', // 10 dias corridos
    });

    expect(result.daysElapsed).toBe(10);
    expect(result.iofRate.toFixed(2)).toBe('66.00');
    expect(result.irRate.toFixed(2)).toBe('22.50');

    const expectedGrossYield = dec('10000').times(
      dec('1.1365').pow(dec('10').dividedBy(365)).minus(1),
    );
    const expectedIof = expectedGrossYield.times('0.66');
    const expectedIrBase = expectedGrossYield.minus(expectedIof);
    const expectedIr = expectedIrBase.times('0.225');

    expect(result.iofWithheld.toFixed(2)).toBe(expectedIof.toFixed(2));
    expect(result.irWithheld.toFixed(2)).toBe(expectedIr.toFixed(2));

    // IR incidiu sobre o rendimento já líquido de IOF, não sobre o bruto
    expect(result.irWithheld.lessThan(expectedGrossYield.times('0.225'))).toBe(
      true,
    );

    const expectedNet = dec('10000')
      .plus(expectedGrossYield)
      .minus(expectedIof)
      .minus(expectedIr);
    expect(result.netValue.toFixed(2)).toBe(expectedNet.toFixed(2));
  });

  it('CDB resgatado exatamente no dia 30: sem IOF (isenção total a partir do dia 30)', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('5000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('12.00'),
      },
      applicationDate: '2026-01-01',
      redemptionDate: '2026-01-31', // 30 dias corridos
    });

    expect(result.daysElapsed).toBe(30);
    expect(result.iofRate.toFixed(2)).toBe('0.00');
    expect(result.iofWithheld.toFixed(2)).toBe('0.00');
    expect(result.irRate.toFixed(2)).toBe('22.50'); // ainda dentro de 180 dias
    expect(result.irWithheld.greaterThan(0)).toBe(true);
  });

  it('CDB resgatado no dia 29: ainda dentro da tabela de IOF (3%)', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('5000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('12.00'),
      },
      applicationDate: '2026-01-01',
      redemptionDate: '2026-01-30', // 29 dias corridos
    });

    expect(result.daysElapsed).toBe(29);
    expect(result.iofRate.toFixed(2)).toBe('3.00');
    expect(result.iofWithheld.greaterThan(0)).toBe(true);
  });

  it('LCI resgatada após 400 dias: sem IR nenhum, só o rendimento bruto', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.LCI,
      principal: dec('10000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('11.00'),
      },
      applicationDate: '2025-01-01',
      redemptionDate: '2026-02-05', // 400 dias corridos
    });

    expect(result.daysElapsed).toBe(400);
    expect(result.iofRate.toFixed(2)).toBe('0.00');
    expect(result.iofWithheld.toFixed(2)).toBe('0.00');
    expect(result.irRate.toFixed(2)).toBe('0.00');
    expect(result.irWithheld.toFixed(2)).toBe('0.00');
    expect(result.grossYield.greaterThan(0)).toBe(true);
    expect(result.netValue.toFixed(2)).toBe(result.grossValue.toFixed(2));
  });

  it('LCA segue a mesma isenção de LCI', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.LCA,
      principal: dec('10000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('11.00'),
      },
      applicationDate: '2025-01-01',
      redemptionDate: '2026-02-05',
    });

    expect(result.irWithheld.toFixed(2)).toBe('0.00');
    expect(result.iofWithheld.toFixed(2)).toBe('0.00');
  });

  it('taxa PREFIXADA aplica o juros compostos diretamente sobre a taxa informada', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('1000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('10.00'),
      }, // prefixado 10% a.a.
      applicationDate: '2025-01-01',
      redemptionDate: '2026-01-01', // ~365 dias
    });

    // ~1 ano a 10% a.a. -> rendimento bruto próximo de 100
    expect(result.grossYield.toFixed(2)).toBe(
      dec('1000')
        .times(
          dec('1.10')
            .pow(new Decimal(result.daysElapsed).dividedBy(365))
            .minus(1),
        )
        .toFixed(2),
    );
  });

  it('taxa indexada (ex: efetiva de 110% do CDI já resolvida) usa o mesmo cálculo que prefixado', () => {
    // nesta fase, CDI/IPCA recebem a taxa efetiva já resolvida manualmente —
    // o cálculo em si não distingue indexType, só usa contractedRate
    const resultIndexed = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('1000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('13.20'),
      }, // "110% do CDI" já resolvido para 13.2% a.a.
      applicationDate: '2025-01-01',
      redemptionDate: '2026-01-01',
    });
    const resultPrefixado = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('1000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('13.20'),
      },
      applicationDate: '2025-01-01',
      redemptionDate: '2026-01-01',
    });

    expect(resultIndexed.grossYield.toFixed(8)).toBe(
      resultPrefixado.grossYield.toFixed(8),
    );
  });

  it('valor líquido nunca é maior que o valor bruto quando há retenção', () => {
    const result = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('10000.00'),
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('15.00'),
      },
      applicationDate: '2026-01-01',
      redemptionDate: '2026-01-06', // 5 dias, IOF alto
    });

    expect(result.netValue.lessThanOrEqualTo(result.grossValue)).toBe(true);
  });
});

/**
 * AS DUAS CONTAGENS DE DIAS NO MESMO CASO.
 *
 * É onde o cálculo indexado quebra: o rendimento acresce por dia ÚTIL
 * (base 252, porque o CDI só é publicado em pregão) e as tabelas de IOF e
 * IR são por dias CORRIDOS desde a aplicação. Um CDB de 200 dias corridos
 * tem ~136 dias úteis; usar 136 na tabela do IR mudaria a alíquota de 20%
 * para 22,5% sem que nenhum total denunciasse.
 */
describe('calculateRedemption — INDEXED, as duas contagens de dias juntas', () => {
  const rates = cdiFixture('2026-01-02', 136);
  const factor = compoundFactor(rates, dec('115'));

  const result = calculateRedemption({
    paperType: FixedIncomePaperType.CDB,
    principal: dec('10000.00'),
    applicationDate: '2026-01-02',
    redemptionDate: '2026-07-21', // 200 dias corridos
    yieldSpec: {
      mode: FixedIncomeRateMode.INDEXED,
      growthFactor: factor,
      coverage: coverageOf(rates.length),
    },
  });

  it('conta 200 dias CORRIDOS e 136 dias ÚTEIS, e devolve os dois', () => {
    expect(result.daysElapsed).toBe(200);
    expect(result.businessDays).toBe(136);
  });

  it('o RENDIMENTO sai do produtório sobre os dias úteis', () => {
    expect(result.grossYield.toFixed(2)).toBe(
      dec('10000').times(factor.minus(1)).toFixed(2),
    );
  });

  it('a alíquota de IR sai dos dias CORRIDOS (20% entre 181 e 360)', () => {
    // Pelos 136 dias úteis a tabela daria 22,5%, que é a faixa até 180.
    // Trocar uma contagem pela outra muda o imposto e nada acusa.
    expect(result.irRate.toFixed(2)).toBe('20.00');
    expect(result.irRate.toFixed(2)).not.toBe('22.50');
  });

  it('IOF é zero pelos dias CORRIDOS, e seria zero pelos úteis também — por isso o IR é o teste que separa', () => {
    expect(result.iofRate.toFixed(2)).toBe('0.00');
  });

  it('a cobertura viaja junto com o número', () => {
    expect(result.coverage).toEqual(coverageOf(136));
  });

  it('cobertura incompleta NÃO zera nem estima: o rendimento é o apurado', () => {
    const partial = cdiFixture('2026-01-02', 134);
    const partialResult = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('10000.00'),
      applicationDate: '2026-01-02',
      redemptionDate: '2026-07-21',
      yieldSpec: {
        mode: FixedIncomeRateMode.INDEXED,
        growthFactor: compoundFactor(partial, dec('115')),
        coverage: coverageOf(partial.length, false),
      },
    });

    expect(partialResult.grossYield.greaterThan(0)).toBe(true);
    expect(partialResult.grossYield.lessThan(result.grossYield)).toBe(true);
    expect(partialResult.coverage!.complete).toBe(false);
    // Os dias corridos NÃO encolhem com a cobertura: o dinheiro ficou
    // aplicado o período inteiro, e é isso que o IR olha.
    expect(partialResult.daysElapsed).toBe(200);
  });

  it('taxa resolvida não inventa dias úteis nem cobertura', () => {
    const resolved = calculateRedemption({
      paperType: FixedIncomePaperType.CDB,
      principal: dec('10000.00'),
      applicationDate: '2026-01-02',
      redemptionDate: '2026-07-21',
      yieldSpec: {
        mode: FixedIncomeRateMode.RESOLVED,
        contractedRate: dec('13.65'),
      },
    });

    // null, e não 0: zero diria "nenhum dia útil", que é outra coisa.
    expect(resolved.businessDays).toBeNull();
    expect(resolved.coverage).toBeNull();
  });
});
