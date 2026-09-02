import Decimal from 'decimal.js';
import { buildLimitUsage, committedOf } from './card-limit.util';

const parts = (over: Partial<Record<string, string>> = {}) => ({
  initialBalance: new Decimal(over.initialBalance ?? '0'),
  purchases: new Decimal(over.purchases ?? '0'),
  refunds: new Decimal(over.refunds ?? '0'),
  payments: new Decimal(over.payments ?? '0'),
});

describe('committedOf', () => {
  it('soma compras, desconta estornos e pagamentos', () => {
    const c = committedOf(
      parts({ purchases: '2500.00', refunds: '100.00', payments: '800.00' }),
    );
    expect(c.toFixed(2)).toBe('1600.00');
  });

  /**
   * A DÍVIDA INICIAL NÃO VIVE EM FATURA NENHUMA — as faturas são derivadas
   * só de transações, e o campo do cadastro não é uma delas. Sem este termo,
   * quem declarasse dever R$ 2.000 ao cadastrar o cartão veria 0% de uso.
   */
  it('inclui a dívida declarada no cadastro do cartão', () => {
    const c = committedOf(
      parts({ initialBalance: '-2000.00', purchases: '500.00' }),
    );
    expect(c.toFixed(2)).toBe('2500.00');
  });

  it('crédito a favor no cadastro reduz o comprometido', () => {
    const c = committedOf(
      parts({ initialBalance: '300.00', purchases: '500.00' }),
    );
    expect(c.toFixed(2)).toBe('200.00');
  });

  /**
   * COM SINAL. Um estorno maior que as compras é crédito a favor e LIBERA
   * limite; somar só os positivos mostraria a barra mais cheia do que está.
   */
  it('estorno maior que as compras derruba o comprometido, sem piso em zero', () => {
    const c = committedOf(parts({ purchases: '100.00', refunds: '900.00' }));
    expect(c.toFixed(2)).toBe('-800.00');
  });

  it('soma em Decimal, sem erro de ponto flutuante', () => {
    const c = committedOf(parts({ purchases: '0.10', refunds: '0.20' }));
    expect(c.toFixed(2)).toBe('-0.10');
  });
});

describe('buildLimitUsage', () => {
  const usage = (limit: string | null, committed: string) =>
    buildLimitUsage(
      limit === null ? null : new Decimal(limit),
      new Decimal(committed),
    );

  it('sem limite cadastrado devolve null, nunca zero nem barra vazia', () => {
    // Zero leria "esgotado" e barra vazia leria "folgado": duas mentiras em
    // direções opostas. `null` obriga a tela a decidir.
    expect(usage(null, '2500.00')).toBeNull();
  });

  it('calcula o disponível sem a tela precisar subtrair dinheiro', () => {
    const u = usage('5000.00', '2500.00')!;
    expect(u.available.toFixed(2)).toBe('2500.00');
    expect(u.usedPercent).toBe(50);
    expect(u.overLimit).toBe(false);
  });

  /**
   * ⚠️ A BARRA TRAVA EM 100 E O TEXTO NÃO. Barra de 130% desenha para fora
   * do card e afirma precisão sobre um número que o app não tem; o tamanho
   * do estouro continua legível.
   */
  it('acima do limite: barra travada em 100, porcentagem crua preservada', () => {
    const u = usage('1000.00', '1300.00')!;
    expect(u.usedPercent).toBe(100);
    expect(u.usedPercentRaw).toBe(130);
    expect(u.overLimit).toBe(true);
    expect(u.available.toFixed(2)).toBe('-300.00');
  });

  it('exatamente no limite NÃO é estouro', () => {
    const u = usage('1000.00', '1000.00')!;
    expect(u.overLimit).toBe(false);
    expect(u.usedPercent).toBe(100);
  });

  it('comprometido negativo vira barra vazia, não barra invertida', () => {
    const u = usage('1000.00', '-200.00')!;
    expect(u.usedPercent).toBe(0);
    expect(u.usedPercentRaw).toBe(-20);
    expect(u.available.toFixed(2)).toBe('1200.00');
  });

  /**
   * ⚠️ PERGUNTA, NUNCA DIAGNÓSTICO. Passar do limite tem três causas que o
   * app não distingue, e afirmar a mais provável estaria errado nas outras
   * duas.
   */
  it('o aviso do estouro oferece as três leituras e manda conferir', () => {
    const texto = usage('1000.00', '1300.00')!.doesNotAnswer;
    expect(texto).toContain('passou do limite cadastrado');
    expect(texto).toContain('rotativo em curso');
    expect(texto).toContain('emissor mudou sem avisar');
    expect(texto).toContain('desatualizado');
    expect(texto).toContain('Confira');
    expect(texto).not.toContain('Você estourou');
  });

  it('sem estouro, a frase do estouro NÃO aparece', () => {
    // Ressalva que aparece sempre deixa de ser lida.
    //
    // O marcador é "passou do limite cadastrado", e não "rotativo": este
    // aparece nas DUAS frases (a do piso cita juros de rotativo como uma das
    // coisas que não são contadas), e casar por ele faria o teste passar com
    // a condição removida. Primeira versão deste teste fazia exatamente isso.
    expect(usage('5000.00', '100.00')!.doesNotAnswer).not.toContain(
      'passou do limite cadastrado',
    );
  });

  it('a ressalva do piso viaja SEMPRE, com ou sem estouro', () => {
    for (const c of ['100.00', '9000.00']) {
      const texto = usage('1000.00', c)!.doesNotAnswer;
      expect(texto).toContain('PISO');
      expect(texto).toContain('não lançou');
    }
  });

  it('o texto não cita rota nem nome de campo', () => {
    const u = usage('1000.00', '1300.00')!;
    for (const texto of [u.answers, u.doesNotAnswer]) {
      expect(texto).not.toContain('`');
      expect(texto).not.toMatch(/\/[a-z-]+\//);
    }
  });
});
