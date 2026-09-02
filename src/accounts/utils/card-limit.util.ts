import Decimal from 'decimal.js';
import { CardLimitUsage } from '../dto/account-balance.dto';

/** As parcelas que formam o comprometido, já lidas do banco. */
export interface CommittedParts {
  /** Dívida declarada no cadastro do cartão, como SALDO (negativa = deve). */
  initialBalance: Decimal;
  /** EXPENSE no cartão, qualquer status menos CANCELED. */
  purchases: Decimal;
  /** INCOME no cartão (estorno), qualquer status menos CANCELED. */
  refunds: Decimal;
  /** TRANSFER para o cartão, só PAID. */
  payments: Decimal;
}

/**
 * O comprometido do cartão — ver o docblock de `CardLimitUsage` para o
 * argumento inteiro de por que não é o `creditCardDebt`.
 *
 * Função separada, e não três linhas dentro do service, para que a
 * propriedade que importa possa ser exercitada: com `initialBalance` zero,
 * este número tem que ser IGUAL à soma dos `remaining` das faturas. É a
 * garantia de que a barra e a tela de Faturas não discordam sobre o mesmo
 * cartão, e ela é testada contra o `CardInvoiceService` de verdade.
 */
export function committedOf(parts: CommittedParts): Decimal {
  return parts.initialBalance
    .negated()
    .plus(parts.purchases)
    .minus(parts.refunds)
    .minus(parts.payments);
}

const ANSWERS = 'Quanto do limite deste cartão já está comprometido.';

/**
 * As ressalvas, montadas conforme o estado — nunca uma lista fixa.
 *
 * A frase do estouro só aparece quando há estouro, e a razão é a mesma do
 * `hasCanceled` do bloco do mês: ressalva que aparece sempre deixa de ser
 * lida, e a esmagadora maioria dos cartões não está estourada.
 */
function doesNotAnswerFor(overLimit: boolean): string {
  const base = [
    'O número é um PISO: conta só o que foi lançado aqui. Compra que você ' +
      'ainda não lançou, juros de rotativo, IOF de fatura atrasada, ' +
      'anuidade e seguro debitados pelo emissor já consumiram limite e não ' +
      'aparecem — todos empurram o uso para cima.',
    'Compra internacional só fecha o valor em real na conversão.',
  ];
  if (overLimit) {
    // ⚠️ PERGUNTA, NUNCA DIAGNÓSTICO — a mesma forma do aviso de evento
    // corporativo. Passar do limite cadastrado tem três causas que o app
    // não distingue, e afirmar a mais provável estaria errado nas outras
    // duas: rotativo em curso, limite que o emissor aumentou sem avisar, ou
    // limite cadastrado aqui e nunca revisto. As três dão o mesmo número.
    base.push(
      'O uso passou do limite cadastrado. Isso é compatível com rotativo em ' +
        'curso, com um limite que o emissor mudou sem avisar, ou com o valor ' +
        'cadastrado aqui estar desatualizado — os três casos dão o mesmo ' +
        'número. Confira o limite no aplicativo do banco.',
    );
  }
  return base.join(' ');
}

/**
 * O bloco de uso, ou `null` quando não há limite cadastrado.
 *
 * `null` é resposta, não ausência de dado: a tela precisa saber que não há
 * limite para não traduzir isso em zero (que leria "esgotado") nem em barra
 * vazia (que leria "folgado").
 */
export function buildLimitUsage(
  creditLimit: Decimal | null,
  committed: Decimal,
): CardLimitUsage | null {
  if (creditLimit === null) return null;

  const usage = new CardLimitUsage();
  usage.creditLimit = creditLimit;
  usage.committed = committed;
  usage.available = creditLimit.minus(committed);

  // A ÚNICA divisão do módulo, e ela é GEOMETRIA: largura de barra, não
  // dinheiro. O CHECK garante `creditLimit > 0`, então não há divisão por
  // zero — mas a guarda fica, porque quem lê este arquivo não tem o CHECK
  // à vista e um NaN aqui viraria barra sem largura, em silêncio.
  const raw = creditLimit.isZero()
    ? 0
    : committed.dividedBy(creditLimit).times(100).toNumber();

  // Uso negativo (crédito a favor maior que as compras) vira barra vazia, e
  // não barra invertida: a barra mostra QUANTO DO LIMITE FOI USADO, e usar
  // menos que nada não é uma quantidade que ela saiba desenhar. O valor
  // continua legível em `available`, que passa do limite.
  usage.usedPercentRaw = Math.round(raw);
  usage.usedPercent = Math.min(100, Math.max(0, Math.round(raw)));
  usage.overLimit = committed.greaterThan(creditLimit);

  usage.answers = ANSWERS;
  usage.doesNotAnswer = doesNotAnswerFor(usage.overLimit);
  return usage;
}
