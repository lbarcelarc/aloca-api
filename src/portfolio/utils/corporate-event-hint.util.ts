import Decimal from 'decimal.js';
import { decimalBr } from '../../common/text/pt-br';

/**
 * Desdobramentos que a heurística reconhece.
 *
 * SÓ RAZÕES INTEIRAS, e a lista é curta de propósito: 1:2, 1:3, 1:4, 1:5
 * e 1:10 cobrem quase todo desdobramento praticado na B3. Aceitar
 * qualquer inteiro faria a banda de suspeita cobrir tanto do eixo que
 * qualquer queda razoável cairia em alguma — e a heurística passaria a
 * acusar sempre.
 */
const RATIOS = [2, 3, 4, 5, 10];

/**
 * ±2%. É apertado de propósito.
 *
 * A banda decide a taxa de falso positivo, e ela é o risco central desta
 * feature: uma ação que caiu 50% DE VERDADE produz exatamente a mesma
 * razão de um desdobramento 1:2 não importado. Não há como distinguir as
 * duas pelo número — só pelo histórico do papel, que o sistema não tem.
 *
 * Com ±2%, a suspeita só aparece quando o preço está quase exatamente na
 * fração; com ±10% ela apareceria em qualquer queda perto da metade, e o
 * aviso viraria ruído que se aprende a ignorar.
 */
const TOLERANCE = new Decimal('0.02');

/**
 * A suspeita, e ela é uma PERGUNTA.
 *
 * Nada aqui afirma que existe evento corporativo faltando: o texto diz
 * com o que a diferença é COMPATÍVEL, oferece a explicação alternativa
 * (o papel simplesmente caiu) e manda conferir. É o que separa um aviso
 * útil de um diagnóstico errado — e, sendo indistinguíveis pelo número, o
 * diagnóstico estaria errado metade das vezes.
 */
export class CorporateEventHint {
  /** `avgPrice / marketPrice`, arredondada, para a pessoa conferir a conta. */
  ratio: string;

  /** O desdobramento compatível, na notação da B3: `1:2`. */
  compatibleSplit: string;

  /** O texto, sempre interrogativo. */
  question: string;
}

/**
 * Compara o preço médio com a cotação e devolve uma suspeita de evento
 * corporativo não importado — ou `null`, que é o caso normal.
 *
 * ---
 * POR QUE ISTO EXISTE NESTE APP EM PARTICULAR
 *
 * A importação da B3 **não traz evento corporativo**, e isso é aviso
 * obrigatório desde o Bloco 3d. Um desdobramento 1:2 não lançado deixa a
 * quantidade pela metade e o preço médio no dobro — silenciosamente, e
 * com aparência de correto. A probabilidade a priori de estar faltando um
 * é ALTA aqui, e é isso que justifica uma heurística que em outro sistema
 * seria ruído.
 *
 * Com a cotação, a divergência virou detectável: `avgPrice / marketPrice`
 * fica perto de um inteiro exatamente quando o ledger está uma
 * proporção inteira defasado.
 *
 * ---
 * SÓ O SENTIDO DO DESDOBRAMENTO. O GRUPAMENTO FICOU DE FORA
 *
 * A matemática é simétrica: um grupamento 2:1 não importado deixaria
 * `marketPrice / avgPrice ≈ 2`. Mas o falso positivo NÃO é simétrico, e é
 * isso que decide:
 *
 * - `avgPrice / marketPrice = 2` significa que o papel caiu 50%;
 * - `marketPrice / avgPrice = 2` significa que o papel DOBROU.
 *
 * Posição que dobrou é o caso comum de quem investe bem. Ligar o sentido
 * inverso poria um alerta de "confira se falta um grupamento" justamente
 * na melhor posição da carteira, repetidamente. Grupamento não importado
 * segue passando batido, e isso está declarado: é a escolha entre errar
 * pouco e errar no lugar mais visível.
 *
 * ---
 * OS DOIS SILÊNCIOS, e os dois são deliberados
 *
 * **Sem cotação, não há o que comparar** e a função devolve `null`: a
 * posição já sai marcada como valorizada a custo, com a razão declarada,
 * e inventar uma suspeita a partir de um lado só seria pior que nada.
 *
 * **Razão perto de um inteiro mas fora da tolerância também é `null`.**
 * Não existe "quase": 1,9 não é 2, e um aviso que dissesse "quase
 * compatível" espalharia dúvida sem oferecer conclusão nenhuma. Ou a
 * diferença está na banda e a pergunta se justifica, ou não está e a tela
 * fica quieta.
 */
export function corporateEventHint(
  avgPrice: Decimal | null | undefined,
  marketPrice: Decimal | null | undefined,
): CorporateEventHint | null {
  // Sem cotação não há comparação possível. Ver "OS DOIS SILÊNCIOS".
  if (!avgPrice || !marketPrice) return null;
  if (avgPrice.lessThanOrEqualTo(0) || marketPrice.lessThanOrEqualTo(0)) {
    return null;
  }

  const ratio = avgPrice.dividedBy(marketPrice);

  for (const candidate of RATIOS) {
    const alvo = new Decimal(candidate);
    const desvio = ratio.minus(alvo).abs().dividedBy(alvo);
    if (desvio.greaterThan(TOLERANCE)) continue;

    const hint = new CorporateEventHint();
    hint.ratio = ratio.toFixed(2);
    hint.compatibleSplit = `1:${candidate}`;
    hint.question =
      `O preço médio está ${decimalBr(ratio)}x a cotação de hoje. Isso é ` +
      `compatível com um desdobramento 1:${candidate} que não tenha sido ` +
      'importado — a importação da B3 não traz evento corporativo, e ele ' +
      'precisa ser lançado à mão. Também pode ser apenas queda do papel: ' +
      'os dois casos dão o mesmo número. Confira o histórico do ativo ' +
      'antes de mexer na posição.';
    return hint;
  }

  return null;
}
