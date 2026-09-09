import Decimal from 'decimal.js';

/**
 * A COMPARAÇÃO CONTRA O CDI, e o que a torna desonesta.
 *
 * O número é `rentabilidade_da_carteira / rendimento_do_CDI × 100` — "a
 * carteira rendeu 88% do CDI". As duas pontas já existem: a de cima é o
 * `percent` do ganho mensal (Modified Dietz), a de baixo sai do
 * `compoundFactor` sobre a série real do Banco Central.
 *
 * ---
 * O PROBLEMA QUE ESTE ARQUIVO EXISTE PARA NOMEAR
 *
 * A carteira comparada INCLUI renda fixa, e a renda fixa deste app é em boa
 * parte indexada ao próprio CDI. Um CDB a 110% do CDI reporta ~110% do CDI:
 * não é erro de conta, é a conta certa sobre uma pergunta que se responde
 * sozinha. Parte do numerador É o denominador.
 *
 * Isso não é motivo para esconder o número — é motivo para DIZER de que ele é
 * feito, que é o que esta base faz em todo lugar. São duas providências, e
 * elas são diferentes:
 *
 * 1. **Sempre**, a frase nomeia a fatia em REAIS. Não "parte do seu
 *    patrimônio é renda fixa", que é ressalva vaga: o valor exato, porque a
 *    API o tem na mão.
 * 2. **Quando a fatia DOMINA**, o número não sai. Aí ele deixou de responder
 *    "a minha carteira bateu o CDI" e passou a devolver a taxa contratada do
 *    próprio CDB, com aparência de veredito.
 *
 * O precedente do item 2 é o `closes` do gasto por categoria no front: quando
 * as partes não fecham com o todo, a barra NÃO é desenhada, porque proporção
 * sobre um todo que não é o todo é número mentindo com aparência de rigor.
 * Barra empilhada e "% do CDI" têm o mesmo defeito — parecem exatos por
 * construção, e quem olha não tem como desconfiar.
 */

/**
 * ⚠️ LIMIAR PROVISÓRIO — e aqui o que é palpite NÃO é o número.
 *
 * ---
 * O CRITÉRIO
 *
 * **A maioria do patrimônio comparado está em renda fixa.** A fração é
 * `renda_fixa / total`, medida no ponto do FIM do mês, e o limiar é onde essa
 * fração passa de metade.
 *
 * Escrito assim, o critério FIXA o número: "maioria" é 0,5, não um valor
 * escolhido a dedo. Isso é diferente do `MIN_EXPOSURE_RATIO`, cujo 0,25 é
 * palpite de verdade — lá o critério (fração do mês exposta) não dizia qual
 * fração bastava.
 *
 * ---
 * O QUE É PROVISÓRIO, ENTÃO
 *
 * É a ESCOLHA DE "MAIORIA" como a régua. Com 40% em renda fixa, 40% da
 * comparação já é consigo mesma, e ainda assim o número sai — porque recusar
 * aí negaria a comparação a uma carteira brasileira absolutamente comum, e a
 * frase do item 1 dá conta desses casos. Onde exatamente o "dá conta" vira
 * "não dá" não foi calibrado com carteira real, **porque não existe uma**: o
 * banco está vazio, e é a mesma limitação que o `dietz.util.ts` já declara.
 *
 * Quando houver histórico, o número muda e o critério não. Por isso o teste
 * em `benchmark.util.spec.ts` monta os casos A PARTIR desta constante
 * (`limiar ± epsilon`) em vez de escrever 0,5: mexer no valor não pode
 * derrubar teste nenhum, mexer no critério tem que derrubar.
 *
 * ---
 * ⚠️ O LIMITE DA MEDIDA, DECLARADO
 *
 * A fração é de RENDA FIXA INTEIRA, não da parte indexada ao CDI. Um
 * prefixado a 12% a.a. não é tautológico — comparar ele com o CDI é uma
 * pergunta legítima —, e mesmo assim ele conta aqui. A separação existe no
 * cadastro (`indexType`), mas **o snapshot não a guarda**: ele guarda o total
 * por CLASSE, e recompor a fatia indexada mês a mês exigiria revalorizar a
 * renda fixa em cada ponto — cálculo caro e uma segunda fonte de verdade para
 * um número que o ponto já tem. A medida erra para o lado de recusar demais,
 * que é o lado certo de errar, e a frase diz "renda fixa" — nunca "indexada
 * ao CDI", que seria afirmar o que não se sabe.
 */
export const MAX_FIXED_INCOME_SHARE = new Decimal('0.5');

/**
 * A fração do patrimônio comparado que está em renda fixa.
 *
 * `null` quando não há total — carteira zerada não tem fração de nada, e
 * devolver 0 diria "não há renda fixa", que é outra coisa.
 */
export function fixedIncomeShare(
  fixedIncomeValue: Decimal,
  total: Decimal,
): Decimal | null {
  if (total.lessThanOrEqualTo(0)) return null;
  return fixedIncomeValue.dividedBy(total);
}

/**
 * A fatia domina quando passa do limiar — ver o critério acima.
 *
 * `null` (sem total) NÃO domina: a recusa por falta de capital já é da
 * rentabilidade, e duplicá-la aqui poria duas frases sobre o mesmo buraco.
 */
export function fixedIncomeDominates(share: Decimal | null): boolean {
  return share !== null && share.greaterThan(MAX_FIXED_INCOME_SHARE);
}

/**
 * O rendimento do índice no período, em PORCENTAGEM, a partir do fator.
 *
 * O `compoundFactor` devolve o fator (1,0105 para 1,05%); o que a tela compara
 * é a taxa. A conversão mora aqui para não ficar espalhada em quem chama.
 */
export function factorToPercent(factor: Decimal): Decimal {
  return factor.minus(1).times(100);
}

/**
 * A carteira em porcentagem do índice.
 *
 * ⚠️ **`null` quando o índice rendeu ZERO ou menos no mês.** Não é defesa
 * teórica: o CDI já esteve em 2% ao ano, e um mês curto com feriado pode
 * chegar perto o bastante de zero para a divisão explodir a escala — "a
 * carteira rendeu 41.000% do CDI" é aritmeticamente correto e não quer dizer
 * nada. Quem chama transforma isso em recusa com frase.
 *
 * O resultado PODE passar de 100 e PODE ser negativo, e os dois são estados
 * normais: bater o CDI é passar de 100, e perder dinheiro num mês em que o
 * CDI rendeu é negativo. Nada é travado aqui — travar seria a mesma classe de
 * defeito do `usedPercent` da barra de limite, que existe travado só porque é
 * LARGURA.
 */
export function percentOfIndex(
  portfolioPercent: Decimal,
  indexPercent: Decimal,
): Decimal | null {
  if (indexPercent.lessThanOrEqualTo(0)) return null;
  return portfolioPercent
    .dividedBy(indexPercent)
    .times(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}
