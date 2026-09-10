import {
  addMonths,
  normalizeToFirstOfMonth,
} from '../../transactions/utils/date.util';
import {
  CardCycle,
  placeCardPurchase,
} from '../../accounts/utils/invoice.util';
import { mesBr } from '../../common/text/pt-br';

/**
 * ⚠️ HORIZONTE PROVISÓRIO, COM O CRITÉRIO ESCRITO.
 *
 * O CRITÉRIO: materializa até onde alguma TELA EXISTENTE consegue pedir.
 * Hoje isso é doze meses — o orçamento e a fatura são mensais e o
 * relatório fiscal é anual, e nenhuma tela deste app sabe perguntar por
 * um mês mais distante que isso. Uma linha além do que alguma tela
 * alcança é uma linha que ninguém vê e que mesmo assim entra em todo
 * `SUM` sem `month`.
 *
 * O VALOR — `12` — é o palpite, na mesma forma de `MIN_EXPOSURE_RATIO`
 * (0,25) e do limiar da base de custo do yield on cost (0,8): o critério
 * está escrito, o número não foi calibrado com uso real, e os testes
 * derivam os casos DA CONSTANTE em vez de escrever `12`. Trocar o
 * horizonte é trocar o número aqui; um teste que escrevesse `12` fixaria
 * o palpite e cairia numa recalibração que não tem nada a dizer sobre
 * ele.
 *
 * Sentido do erro, para quem calibrar: subir materializa mais futuro
 * (mais linha para quem só quer ver o mês) e desce o custo de um top-up;
 * descer deixa a série mais curta e faz o top-up acontecer mais vezes.
 */
export const HORIZONTE_MESES = 12;

/**
 * ⚠️ CARTÃO TEM HORIZONTE CURTO, E NÃO É ECONOMIA — É A REGRA DE
 * CONGELAMENTO DO BLOCO 4a.
 *
 * A atribuição de fatura roda UMA VEZ, no nascimento da linha, e fica
 * congelada em `competenceDate`: é o que impede que mudar `closingDay`
 * reescreva faturas já vistas. Materializar doze meses à frente
 * congelaria DOZE atribuições futuras com a regra de HOJE — e trocar o
 * dia de fechamento no mês 4 deixaria oito ocorrências congeladas com uma
 * regra que não vale mais, sem nada denunciando.
 *
 * Dois meses é a janela em que esse erro cabe: o mês da fatura aberta e o
 * seguinte. O `closingRuleChangeWarning` passa a CONTAR as ocorrências
 * futuras já geradas, então o estrago fica dito em vez de deduzido.
 *
 * A alternativa era deixar cartão fora da v1. Foi recusada porque
 * "assinatura" é um dos três casos que motivaram o bloco, e assinatura
 * quase sempre está no cartão.
 */
export const HORIZONTE_MESES_CARTAO = 2;

/**
 * Teto de segurança do laço. Não é regra de negócio: é o que impede um
 * `intervalMonths` inesperado (ou um fim que nunca chega) de virar laço
 * infinito dentro de um `GET`. Com o horizonte de 12 meses e passo
 * mensal, o normal são 13 iterações.
 */
const MAX_ITERACOES = 1000;

export interface OcorrenciaPlanejada {
  /** Índice na série, a partir de 0. É ele que conta contra `maxOccurrences`. */
  index: number;
  /** Dia 1 do mês de competência — a chave da unique, junto com a regra. */
  competenceDate: string;
  dueDate: string;
  /**
   * Só em cartão: a data da COMPRA, que vira `paidAt`. Em conta de caixa
   * é nula, porque a ocorrência nasce PENDING e o dinheiro ainda não
   * andou.
   */
  purchaseDate: string | null;
}

export interface PlanoDaRegra {
  startDate: string;
  firstDueDate: string | null;
  intervalMonths: number;
  endDate: string | null;
  maxOccurrences: number | null;
  /** Não nulo => regra de cartão, e o vencimento sai do fechamento. */
  cycle: CardCycle | null;
}

/** Erro de FORMA da série, não de dado do usuário: nunca deve acontecer. */
export class OcorrenciaDuplicadaError extends Error {
  constructor(competenceDate: string) {
    super(
      `A regra produziu duas ocorrências para ${mesBr(competenceDate)}. ` +
        'A série tem que ter no máximo uma por mês de competência — é o que a ' +
        'unique do banco garante, e chegar aqui significa que o passo da ' +
        'regra e a regra de fechamento do cartão discordam.',
    );
  }
}

export function horizonteDe(cycle: CardCycle | null): number {
  return cycle ? HORIZONTE_MESES_CARTAO : HORIZONTE_MESES;
}

/**
 * A última competência que o top-up materializa, dado o dia de hoje.
 *
 * O mês corrente entra sempre: quem cadastra o aluguel hoje quer ver a
 * parcela deste mês, não a do mês que vem.
 */
export function limiteDoHorizonte(
  hoje: string,
  cycle: CardCycle | null,
): string {
  return normalizeToFirstOfMonth(addMonths(hoje, horizonteDe(cycle)));
}

/**
 * As ocorrências da regra até a competência limite, inclusive.
 *
 * PURA: não sabe o que já existe no banco. Quem decide o que inserir é o
 * top-up, e é a unique que decide o que é duplicata — assim o plano é o
 * mesmo tenha a série sido gerada uma vez ou dez.
 *
 * ⚠️ A ÂNCORA É SEMPRE `startDate`, nunca a ocorrência anterior:
 * `addMonths(start, i * passo)`. Encadear a partir da anterior produz o
 * drift 31/01 -> 28/02 -> 28/03, que o parcelamento já evita do mesmo
 * jeito. Em fevereiro o dia é clampado e em março ele VOLTA a 31.
 */
export function ocorrenciasAte(
  regra: PlanoDaRegra,
  ateCompetencia: string,
): OcorrenciaPlanejada[] {
  const limite = normalizeToFirstOfMonth(ateCompetencia);
  const ocorrencias: OcorrenciaPlanejada[] = [];
  const vistas = new Set<string>();

  for (let i = 0; i < MAX_ITERACOES; i++) {
    if (regra.maxOccurrences !== null && i >= regra.maxOccurrences) break;

    const passo = i * regra.intervalMonths;
    // A data do EVENTO — a compra, no cartão; o mês de competência, na
    // conta. O fim por data é aferido aqui, e não na competência: em
    // cartão a competência já é o vencimento da fatura, que cai um ou
    // dois meses adiante, e "vale até dezembro" fala de quando a despesa
    // acontece, não de quando a fatura vence.
    const ancora = addMonths(regra.startDate, passo);
    if (regra.endDate !== null && ancora > regra.endDate) break;

    const planejada = regra.cycle
      ? ocorrenciaDeCartao(i, ancora, regra.cycle)
      : ocorrenciaDeCaixa(i, ancora, regra.firstDueDate, passo);

    if (planejada.competenceDate > limite) break;

    if (vistas.has(planejada.competenceDate)) {
      throw new OcorrenciaDuplicadaError(planejada.competenceDate);
    }
    vistas.add(planejada.competenceDate);
    ocorrencias.push(planejada);
  }

  return ocorrencias;
}

function ocorrenciaDeCaixa(
  index: number,
  ancora: string,
  firstDueDate: string | null,
  passo: number,
): OcorrenciaPlanejada {
  return {
    index,
    competenceDate: normalizeToFirstOfMonth(ancora),
    // `firstDueDate` é NOT NULL em regra de caixa (o service garante os
    // dois sentidos); o fallback existe só para não depender de `!`.
    dueDate: addMonths(firstDueDate ?? ancora, passo),
    purchaseDate: null,
  };
}

/**
 * No cartão a competência NÃO é o mês da compra: é o mês em que a fatura
 * vence, pela mesma `placeCardPurchase` que `POST /transactions/card-purchase`
 * usa. Reimplementar a colocação aqui daria uma segunda regra de
 * fechamento capaz de discordar da primeira — o erro moveria dinheiro de
 * mês sem alterar nenhum total anual, e nenhum relatório denunciaria.
 */
function ocorrenciaDeCartao(
  index: number,
  ancora: string,
  cycle: CardCycle,
): OcorrenciaPlanejada {
  const colocacao = placeCardPurchase(ancora, cycle);
  return {
    index,
    competenceDate: colocacao.referenceMonth,
    dueDate: colocacao.dueDate,
    purchaseDate: ancora,
  };
}
