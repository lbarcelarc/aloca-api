import Decimal from 'decimal.js';
import {
  MAX_FIXED_INCOME_SHARE,
  factorToPercent,
  fixedIncomeDominates,
  fixedIncomeShare,
  percentOfIndex,
} from './benchmark.util';

/**
 * ⚠️ **OS CASOS SÃO MONTADOS A PARTIR DA CONSTANTE, e isso é o ponto.**
 *
 * O limiar da fatia dominante é PROVISÓRIO — o critério ("a maioria do
 * patrimônio comparado está em renda fixa") é que não é. Um teste escrevendo
 * `0.5` fixaria o palpite: recalibrar o número com carteira real derrubaria
 * testes que não têm nada a dizer sobre a mudança, e a saída barata seria
 * atualizar o número nos dois lugares — que é como um critério vira folclore.
 *
 * Montando de `limiar ± epsilon`, mexer no VALOR não derruba nada e mexer no
 * CRITÉRIO derruba tudo. É a mesma forma do teste de propriedade do
 * `MIN_EXPOSURE_RATIO` em `dietz.util.spec.ts`.
 */
describe('a fatia dominante de renda fixa', () => {
  const EPSILON = new Decimal('0.0001');
  const TOTAL = new Decimal('10000.00');

  /** A fatia em reais que produz exatamente a fração pedida do total. */
  const comFracao = (fracao: Decimal) => TOTAL.times(fracao);

  it('NÃO domina logo ABAIXO do limiar', () => {
    const share = fixedIncomeShare(
      comFracao(MAX_FIXED_INCOME_SHARE.minus(EPSILON)),
      TOTAL,
    );
    expect(fixedIncomeDominates(share)).toBe(false);
  });

  it('domina logo ACIMA do limiar', () => {
    const share = fixedIncomeShare(
      comFracao(MAX_FIXED_INCOME_SHARE.plus(EPSILON)),
      TOTAL,
    );
    expect(fixedIncomeDominates(share)).toBe(true);
  });

  it('EXATAMENTE no limiar não domina — a régua é "passa de", não "chega a"', () => {
    // Empate não é maioria. Fixa o lado da desigualdade, que é a metade do
    // critério que um `>=` trocado por `>` quebraria em silêncio.
    const share = fixedIncomeShare(comFracao(MAX_FIXED_INCOME_SHARE), TOTAL);
    expect(fixedIncomeDominates(share)).toBe(false);
  });

  it('a fração é renda fixa sobre o TOTAL, e não sobre o resto', () => {
    // O critério nomeia o denominador. Sobre o resto (o que não é renda
    // fixa), 6.000 de 10.000 daria 1,5 e a régua mudaria de significado.
    expect(fixedIncomeShare(new Decimal('6000'), TOTAL)?.toString()).toBe(
      '0.6',
    );
  });

  it('carteira sem total nenhum NÃO domina — a recusa dali é de outro campo', () => {
    // Sem capital, quem recusa é a rentabilidade (`percentRefusedBecause`).
    // Domínio aqui poria duas frases sobre o mesmo buraco.
    expect(fixedIncomeShare(new Decimal('0'), new Decimal('0'))).toBeNull();
    expect(fixedIncomeDominates(null)).toBe(false);
  });
});

describe('a carteira em porcentagem do índice', () => {
  it('converte o fator do produtório em taxa', () => {
    expect(factorToPercent(new Decimal('1.0105')).toString()).toBe('1.05');
  });

  it('bater o índice PASSA de 100, e nada é travado', () => {
    // Travar seria a mesma classe de defeito do `usedPercent` da barra de
    // limite, que só é travado porque é LARGURA.
    expect(
      percentOfIndex(new Decimal('2.10'), new Decimal('1.05'))?.toString(),
    ).toBe('200');
  });

  it('perder num mês em que o índice rendeu é NEGATIVO, e é resultado', () => {
    expect(
      percentOfIndex(new Decimal('-0.50'), new Decimal('1.00'))?.toString(),
    ).toBe('-50');
  });

  it('índice ZERO ou negativo devolve null — a divisão explodiria a escala', () => {
    // Não é defesa teórica: com o CDI perto de zero, "41.000% do CDI" é
    // aritmeticamente correto e não quer dizer nada.
    expect(percentOfIndex(new Decimal('0.92'), new Decimal('0'))).toBeNull();
    expect(
      percentOfIndex(new Decimal('0.92'), new Decimal('-0.01')),
    ).toBeNull();
  });

  it('escala 2, como todo decimal que vai à tela', () => {
    expect(
      percentOfIndex(new Decimal('0.92'), new Decimal('1.05'))?.toString(),
    ).toBe('87.62');
  });
});
