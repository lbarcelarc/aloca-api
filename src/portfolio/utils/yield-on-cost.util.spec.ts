import Decimal from 'decimal.js';
import {
  MIN_COST_BASE_RATIO,
  WINDOW_MONTHS,
  costBaseChanged,
  proventosNaJanela,
  yieldPercent,
  yieldWindow,
} from './yield-on-cost.util';
import {
  Operation,
  OperationType,
} from '../../operations/entities/operation.entity';

const op = (type: OperationType, date: string, amount?: string) =>
  ({
    type,
    operationDate: date,
    totalAmount: amount ? new Decimal(amount) : null,
  }) as Operation;

/**
 * A JANELA — doze meses corridos terminando no último mês FECHADO.
 */
describe('a janela do yield', () => {
  it('termina no último mês fechado, não em hoje', () => {
    // Terminando hoje, o número mudaria todo dia no meio do mês e deixaria de
    // casar com o regime de fechamento do resto do app.
    expect(yieldWindow(new Date('2026-09-09T12:00:00Z'))).toEqual({
      from: '2025-09-01',
      through: '2026-08-31',
    });
  });

  it('cobre exatamente doze meses, em qualquer ponto do ano', () => {
    // Ano-calendário está fora porque NÃO tem tamanho fixo: em janeiro teria
    // duas semanas e em dezembro um ano, e o mesmo papel reportaria números
    // incomparáveis conforme o mês em que se olha.
    for (const hoje of ['2026-01-05', '2026-06-30', '2026-12-31']) {
      const w = yieldWindow(new Date(`${hoje}T12:00:00Z`));
      const meses =
        (Number(w.through.slice(0, 4)) - Number(w.from.slice(0, 4))) * 12 +
        (Number(w.through.slice(5, 7)) - Number(w.from.slice(5, 7))) +
        1;
      expect(meses).toBe(WINDOW_MONTHS);
    }
  });

  it('vira o ano corretamente', () => {
    expect(yieldWindow(new Date('2026-01-15T12:00:00Z'))).toEqual({
      from: '2025-01-01',
      through: '2025-12-31',
    });
  });
});

describe('os proventos da janela', () => {
  const janela = { from: '2025-09-01', through: '2026-08-31' };

  it('recorta por DATA-EX, e só dividendo e JCP', () => {
    // `paymentDate` NÃO é coluna — é entrada que vai para a linha de caixa. Um
    // provento sem conta vinculada não tem data de pagamento em lugar nenhum,
    // então a data-ex é a única sempre presente.
    const ops = [
      op(OperationType.DIVIDEND, '2026-03-10', '100.00'),
      op(OperationType.JCP, '2026-05-20', '80.00'),
      op(OperationType.BUY, '2026-04-01'),
      op(OperationType.DIVIDEND, '2025-08-31', '999.00'), // véspera da janela
      op(OperationType.DIVIDEND, '2026-09-01', '999.00'), // dia seguinte
    ];

    expect(proventosNaJanela(ops, janela).map((o) => o.operationDate)).toEqual([
      '2026-03-10',
      '2026-05-20',
    ]);
  });

  it('as duas bordas são INCLUSIVAS', () => {
    const ops = [
      op(OperationType.DIVIDEND, '2025-09-01', '10.00'),
      op(OperationType.DIVIDEND, '2026-08-31', '10.00'),
    ];

    expect(proventosNaJanela(ops, janela)).toHaveLength(2);
  });
});

/**
 * ⚠️ **OS CASOS SÃO MONTADOS A PARTIR DA CONSTANTE.**
 *
 * O limiar é PROVISÓRIO; o critério ("a base de custo mudou a ponto de o
 * numerador e o denominador descreverem posições diferentes") é que não é. Um
 * teste escrevendo `0.8` fixaria o palpite, e recalibrar derrubaria testes que
 * não têm nada a dizer sobre a mudança — que é como um critério vira folclore.
 */
describe('a base de custo que mudou dentro da janela', () => {
  const EPSILON = new Decimal('0.001');
  const ATUAL = new Decimal('10000.00');
  const comRazao = (r: Decimal) => ATUAL.times(r);

  it('NÃO mudou logo ACIMA do limiar', () => {
    expect(
      costBaseChanged(comRazao(MIN_COST_BASE_RATIO.plus(EPSILON)), ATUAL),
    ).toBe(false);
  });

  it('mudou logo ABAIXO do limiar', () => {
    expect(
      costBaseChanged(comRazao(MIN_COST_BASE_RATIO.minus(EPSILON)), ATUAL),
    ).toBe(true);
  });

  it('EXATAMENTE no limiar NÃO muda — a régua é "abaixo de", não "chega a"', () => {
    expect(costBaseChanged(comRazao(MIN_COST_BASE_RATIO), ATUAL)).toBe(false);
  });

  it('posição INALTERADA nunca muda', () => {
    expect(costBaseChanged(ATUAL, ATUAL)).toBe(false);
  });

  /**
   * ⚠️ A ASSIMETRIA É DE PROPÓSITO, e este é o lado que se esquece.
   */
  it('ENCOLHER também recusa: o denominador fica menor que quem recebeu', () => {
    // Vendeu parte. Os proventos foram pagos sobre a posição cheia e o custo
    // atual é o do resto: a taxa sairia MAIOR do que a verdadeira.
    expect(costBaseChanged(new Decimal('20000.00'), ATUAL)).toBe(true);
  });

  it('vendeu TUDO: sem custo, não há fração de nada', () => {
    expect(costBaseChanged(ATUAL, new Decimal('0'))).toBe(true);
  });
});

describe('a taxa', () => {
  it('é o recebido sobre o custo, escala 2', () => {
    expect(
      yieldPercent(new Decimal('240.00'), new Decimal('5000.00'))?.toString(),
    ).toBe('4.8');
  });

  it('⚠️ PASSA de 100 quando a posição já pagou mais do que custou', () => {
    // É fato, e é exatamente o caso que quem acompanha yield on cost procura.
    // Travar seria o defeito do `usedPercent` da barra de limite, que só é
    // travado porque é LARGURA.
    expect(
      yieldPercent(new Decimal('6000.00'), new Decimal('5000.00'))?.toString(),
    ).toBe('120');
  });

  it('sem custo devolve null — não zero', () => {
    expect(yieldPercent(new Decimal('240.00'), new Decimal('0'))).toBeNull();
  });
});
