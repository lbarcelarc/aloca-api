import Decimal from 'decimal.js';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';
import { calculatePosition } from '../../operations/utils/position-calculator.util';
import {
  firstDayOf,
  lastDayOf,
  previousMonthOf,
} from '../../patrimony/utils/month.util';

/**
 * YIELD ON COST — quanto a posição PAGOU por ano em relação ao que custou.
 *
 * `proventos_da_janela / custo_atual × 100`. Os dois termos são FATOS DE
 * LEDGER: dinheiro que chegou e dinheiro que foi pago. Não há cotação em
 * lugar nenhum desta conta, e é isso que a separa da variação por posição.
 *
 * ---
 * ⚠️ ELE NÃO É A VARIAÇÃO POR POSIÇÃO, QUE ESTÁ RECUSADA
 *
 * A recusa daquela ("+9,2% ao lado do valor") vale para `valor / custo − 1`,
 * e os três motivos dela não alcançam este número:
 *
 * | eixo         | variação por posição      | yield on cost          |
 * | ------------ | ------------------------- | ---------------------- |
 * | numerador    | precisa de COTAÇÃO        | dinheiro que CHEGOU    |
 * | responde     | quanto rendeu             | quanto PAGOU           |
 * | troca de base| sim (mercado/custo)       | não — os dois são ledger |
 * | provento     | CONTAMINA a razão         | É o numerador          |
 *
 * O vazamento do provento, que era o primeiro motivo da recusa, aqui muda de
 * lado: em vez de sujar o numerador, ele É o numerador. Sobram o denominador
 * que cresce e o JCP líquido — e os dois viram recusa e ressalva abaixo, em
 * vez de derrubar o número inteiro.
 *
 * ---
 * A JANELA: DOZE MESES CORRIDOS, TERMINANDO NO ÚLTIMO MÊS FECHADO
 *
 * Ano-calendário está fora porque **não tem tamanho fixo**: em janeiro ela
 * tem duas semanas e em dezembro tem um ano, e o mesmo papel reportaria
 * números incomparáveis conforme o mês em que se olha. "Desde a compra"
 * também não — anualizar dezoito meses ou dois é o mesmo defeito que a quinta
 * recusa do Dietz existe para impedir.
 *
 * Doze corridos é a única janela que sempre tem um ano. Termina no último mês
 * FECHADO, e não em hoje, senão o número mudaria todo dia no meio do mês e
 * deixaria de casar com o regime de fechamento do resto do app.
 *
 * ⚠️ **A janela é de DATA-EX, e não de pagamento** — não por escolha, por
 * disponibilidade: `paymentDate` NÃO É COLUNA, é entrada que vai para a linha
 * de caixa, e um provento registrado sem conta vinculada não tem data de
 * pagamento guardada em lugar nenhum. `operationDate` (a data-ex) é a única
 * sempre presente. Consequência declarada: provento com ex em 28/07 e
 * pagamento em 15/08 conta na janela de julho.
 */

/** Quantos meses a janela cobre. Não é limiar, é a definição de "por ano". */
export const WINDOW_MONTHS = 12;

/**
 * ⚠️ LIMIAR PROVISÓRIO — o CRITÉRIO é que não é.
 *
 * ---
 * O CRITÉRIO
 *
 * **A base de custo cresceu dentro da janela a ponto de o numerador e o
 * denominador descreverem posições diferentes.** A fração é
 * `custo_no_início / custo_atual`: os proventos foram pagos sobre a posição
 * de então, e o denominador é a de agora.
 *
 * Quando ela cai abaixo do limiar, a taxa é recusada — não corrigida. Corrigir
 * exigiria ponderar cada provento pela base de custo da própria data-ex
 * (`Σ pᵢ/cᵢ`, que a timeline até entrega de graça), e isso é soma de RAZÕES:
 * "R$ 240,00 sobre R$ 5.000,00" alguém confere, aquilo ninguém confere.
 * Trocaria um número recusável por um número inconferível.
 *
 * ---
 * O QUE É PROVISÓRIO
 *
 * O `0,8` — comprar 25% a mais no meio da janela ainda deixa o número
 * legível, dobrar a posição não. **Não foi calibrado com carteira real porque
 * não existe uma**, a mesma limitação que `dietz.util.ts` e
 * `benchmark.util.ts` já declaram.
 *
 * Quando houver histórico, o número muda e o critério não. Por isso o teste
 * monta os casos A PARTIR desta constante (`limiar ± epsilon`) em vez de
 * escrever `0.8`: mexer no VALOR não pode derrubar teste nenhum, mexer no
 * CRITÉRIO tem que derrubar.
 *
 * ⚠️ **Só o CRESCIMENTO recusa, e a assimetria é de propósito.** Vender parte
 * reduz o custo atual e a fração passa de 1 — ali o denominador é MENOR que a
 * posição que recebeu os proventos, e o número sai maior do que a taxa
 * verdadeira. Isso é `> 1`, e também recusa: ver `costBaseChanged`.
 */
export const MIN_COST_BASE_RATIO = new Decimal('0.8');

export interface YieldWindow {
  from: string;
  through: string;
}

/**
 * Os doze meses fechados que terminam no mês anterior ao de `reference`.
 *
 * Com `reference` em 09/09/2026: de 01/09/2025 a 31/08/2026.
 */
export function yieldWindow(reference: Date): YieldWindow {
  const through = previousMonthOf(reference);
  const inicio = new Date(`${through}T12:00:00Z`);
  inicio.setUTCMonth(inicio.getUTCMonth() - (WINDOW_MONTHS - 1));
  return {
    from: firstDayOf(inicio.toISOString().slice(0, 10)),
    through: lastDayOf(through),
  };
}

export function isProvento(op: Operation): boolean {
  return op.type === OperationType.DIVIDEND || op.type === OperationType.JCP;
}

/** Os proventos com DATA-EX dentro da janela. */
export function proventosNaJanela(
  operations: Operation[],
  window: YieldWindow,
): Operation[] {
  return operations.filter(
    (op) =>
      isProvento(op) &&
      op.operationDate >= window.from &&
      op.operationDate <= window.through,
  );
}

/**
 * O custo da posição no INÍCIO da janela — replay das operações anteriores.
 *
 * `calculatePosition` já é o replay: basta dar a ele só o que aconteceu antes
 * de `from`. Reimplementar a regra de preço médio aqui seria uma segunda fonte
 * de verdade sobre a base que alimenta a apuração de IR.
 */
export function costAtWindowStart(
  operations: Operation[],
  window: YieldWindow,
): Decimal {
  const antes = operations.filter((op) => op.operationDate < window.from);
  return calculatePosition(antes).totalCost;
}

/**
 * A base de custo mudou a ponto de a taxa deixar de ser sobre uma posição só.
 *
 * ⚠️ **Os dois lados recusam**, e por razões espelhadas: cresceu demais e o
 * denominador é maior que a posição que recebeu os proventos (taxa
 * subestimada); encolheu e o denominador é menor (taxa superestimada).
 */
export function costBaseChanged(
  costAtStart: Decimal,
  currentCost: Decimal,
): boolean {
  if (currentCost.lessThanOrEqualTo(0)) return true;
  const razao = costAtStart.dividedBy(currentCost);
  return razao.lessThan(MIN_COST_BASE_RATIO) || razao.greaterThan(1);
}

/**
 * A taxa. `null` quando o custo atual não é base de fração nenhuma.
 *
 * ⚠️ **Pode passar de 100 e não é travada** — uma posição antiga que já pagou
 * mais do que custou é fato, e é exatamente o caso que quem acompanha yield on
 * cost está procurando. Travar seria o defeito do `usedPercent` da barra de
 * limite, que só é travado porque é LARGURA.
 */
export function yieldPercent(
  received: Decimal,
  currentCost: Decimal,
): Decimal | null {
  if (currentCost.lessThanOrEqualTo(0)) return null;
  return received
    .dividedBy(currentCost)
    .times(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}
