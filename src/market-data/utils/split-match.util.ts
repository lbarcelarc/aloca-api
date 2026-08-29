import Decimal from 'decimal.js';
import { ProviderSplit } from '../quote-provider.client';

/**
 * ±5 dias corridos entre a data do provedor e a data lançada no ledger.
 *
 * A janela existe porque as duas datas NÃO são a mesma coisa e nunca
 * serão: o provedor marca o evento no pregão EX (o primeiro dia em que o
 * papel negocia já desdobrado), e quem lança à mão usa o que tem no
 * extrato — data da aprovação em assembleia, data do anúncio, ou o dia em
 * que a corretora atualizou a posição. Entre a deliberação e o ex costuma
 * haver alguns dias úteis.
 *
 * Cinco dias corridos cobrem esse desencontro sem abrir a porta para
 * casar eventos diferentes: dois desdobramentos do MESMO papel a menos de
 * uma semana um do outro não acontecem na prática, e se acontecessem a
 * razão os separaria de qualquer forma.
 *
 * A janela NÃO afrouxa a razão. Ver `sameRatio`.
 */
export const SPLIT_DATE_TOLERANCE_DAYS = 5;

/** O que o ledger tem lançado: um `SPLIT`/`REVERSE_SPLIT` do usuário. */
export interface RegisteredSplit {
  /** `YYYY-MM-DD` — o `operationDate` da operação. */
  date: string;
  from: number;
  to: number;
}

/**
 * Razão igual, comparada como FRAÇÃO e não como par de números.
 *
 * `110:100` e `11:10` são o mesmo evento escrito de dois jeitos, e o
 * provedor usa os dois (medido: ITUB4 publica `110:100` em 2025 e `11:10`
 * em 2016). Comparar campo a campo recusaria o par legítimo e faria a
 * detecção acusar evento faltando onde ele está lançado — falso positivo
 * no sentido pior, porque manda o usuário mexer numa posição correta.
 *
 * A comparação é por multiplicação cruzada em `Decimal`: `a.to/a.from ==
 * b.to/b.from` sem divisão, portanto sem resíduo de arredondamento a
 * decidir se `1/3` é igual a `1/3`.
 */
function sameRatio(
  a: { from: number; to: number },
  b: RegisteredSplit,
): boolean {
  return new Decimal(a.to)
    .times(b.from)
    .equals(new Decimal(b.to).times(a.from));
}

/** Distância em dias corridos entre duas datas `YYYY-MM-DD`. */
function daysApart(a: string, b: string): number {
  const ms = Math.abs(
    Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`),
  );
  return Math.round(ms / 86_400_000);
}

/**
 * O evento do provedor corresponde ao que está lançado no ledger?
 *
 * As duas condições são conjuntas e NENHUMA delas sozinha basta:
 *
 * - **razão igual**, sempre exata. Dentro da janela de datas, um
 *   desdobramento 1:2 lançado NÃO explica um 1:3 do provedor — são dois
 *   eventos, e casá-los faria o que faltava sumir do relatório;
 * - **data dentro de ±5 dias**. Fora da janela é outro evento do mesmo
 *   papel, e papel que desdobra costuma desdobrar de novo com a mesma
 *   razão anos depois (medido: MGLU3 tem dois `8:1`, em 2017 e 2019).
 *   Casar por razão sozinha daria o desdobramento de 2017 como
 *   explicação do de 2019, e o de 2019 nunca apareceria como faltando.
 */
export function matchesRegisteredSplit(
  providerSplit: ProviderSplit,
  registered: RegisteredSplit,
): boolean {
  return (
    sameRatio(providerSplit, registered) &&
    daysApart(providerSplit.date, registered.date) <= SPLIT_DATE_TOLERANCE_DAYS
  );
}

/**
 * Os eventos que o provedor declara e o ledger NÃO tem — em ordem
 * cronológica.
 *
 * ---
 * POR QUE ISTO É DIFERENTE DO `corporateEventHint`
 *
 * A heurística do portfólio compara preço médio com cotação e faz uma
 * PERGUNTA, porque um papel que caiu 50% produz o mesmo número de um
 * desdobramento 1:2 e as duas causas são indistinguíveis pelo número.
 * Aqui não há heurística nenhuma: o provedor DECLARA que houve
 * desdobramento 2:1 em 28/04/2021, e o ledger ou tem esse lançamento ou
 * não tem. É uma conferência de fatos, não uma suspeita.
 *
 * Duas consequências que valem para quem for construir em cima:
 *
 * - **o GRUPAMENTO entra aqui**, ao contrário da heurística. Lá ele
 *   ficou de fora porque o falso positivo cairia na melhor posição da
 *   carteira (papel que dobrou produz o mesmo número); aqui não existe
 *   falso positivo desse tipo, porque a existência do evento não é
 *   inferida do preço. Medido: MGLU3 declara `1:10` em 27/05/2024.
 * - **a ausência de evento no provedor não prova nada sobre BONIFICAÇÃO**:
 *   `events.splits` não a traz, e ela também mexe no preço médio. Este
 *   util responde por desdobramento e grupamento, e só.
 *
 * ---
 * O RECORTE POR PERÍODO É DE QUEM CHAMA, E NÃO É DETALHE
 *
 * Esta função compara as duas listas que recebe, e NADA MAIS: ela não
 * sabe desde quando a posição existe. Evento do provedor anterior à
 * primeira compra não é lacuna do ledger — não havia posição para
 * desdobrar —, e passar a lista inteira do papel faria ele aparecer como
 * faltando.
 *
 * A consequência não é um aviso a mais numa tela: a lacuna RECUSA o
 * backfill INTEIRO, porque cada ponto da série é a soma de todos os
 * papéis e um ticker defasado corrompe todos os pontos, não só a linha
 * dele. Ou seja, split anterior à primeira compra entrando como lacuna
 * seria recusa FALSA travando backfill legítimo — e o usuário não teria o
 * que lançar para destravar, porque não falta nada.
 *
 * **Quem chama corta `providerSplits` pela data da primeira operação da
 * posição** (a primeira compra naquele par ativo/corretora) antes de
 * passar a lista.
 */
export function unregisteredSplits(
  providerSplits: ProviderSplit[],
  registered: RegisteredSplit[],
): ProviderSplit[] {
  return providerSplits
    .filter(
      (split) => !registered.some((r) => matchesRegisteredSplit(split, r)),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * O fator que desfaz o ajuste do provedor numa data passada: o produto
 * das razões de todos os splits POSTERIORES a ela.
 *
 * ---
 * PARA QUE ISTO EXISTE
 *
 * Os fechamentos do Yahoo já vêm nas ações de HOJE (ver
 * `DailyCloseSeries`). A quantidade do ledger numa data passada está nas
 * ações DAQUELA data. Multiplicar os dois vale a posição pela razão
 * errada — e no sentido de MENOS, que é o pior: patrimônio encolhe no
 * histórico sem nada denunciando.
 *
 * `preçoDaquele dia = close(d) × cumulativeSplitFactorAfter(d, splits)`.
 *
 * O corte é ESTRITAMENTE posterior (`> date`), não `>=`: o split do dia
 * `d` já está dentro do fechamento de `d`, que é o primeiro pregão
 * negociado na proporção nova. Incluí-lo aplicaria o ajuste duas vezes,
 * e o erro seria de 100% num único ponto da série.
 */
export function cumulativeSplitFactorAfter(
  date: string,
  splits: ProviderSplit[],
): Decimal {
  return splits
    .filter((split) => split.date > date)
    .reduce(
      (factor, split) =>
        factor.times(new Decimal(split.to).dividedBy(split.from)),
      new Decimal(1),
    );
}
