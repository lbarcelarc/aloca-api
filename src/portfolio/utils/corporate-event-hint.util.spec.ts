import Decimal from 'decimal.js';
import { corporateEventHint } from './corporate-event-hint.util';

const dec = (v: string) => new Decimal(v);

describe('corporateEventHint', () => {
  describe('quando a suspeita se justifica', () => {
    it('preço médio no DOBRO da cotação sugere desdobramento 1:2', () => {
      // O caso real: 1:2 não importado deixa a quantidade pela metade e o
      // preço médio no dobro, com aparência de correto.
      const hint = corporateEventHint(dec('20.00'), dec('10.00'))!;

      expect(hint.compatibleSplit).toBe('1:2');
      expect(hint.ratio).toBe('2.00');
    });

    it.each([
      ['3', '30.00', '10.00', '1:3'],
      ['4', '40.00', '10.00', '1:4'],
      ['5', '50.00', '10.00', '1:5'],
      ['10', '100.00', '10.00', '1:10'],
    ])('razão %s é reconhecida', (_n, avg, market, esperado) => {
      expect(corporateEventHint(dec(avg), dec(market))!.compatibleSplit).toBe(
        esperado,
      );
    });

    it('aceita dentro da tolerância de ±2%', () => {
      // 19,70 / 10 = 1,97 -> desvio de 1,5%, dentro da banda.
      expect(corporateEventHint(dec('19.70'), dec('10.00'))).not.toBeNull();
      expect(corporateEventHint(dec('20.30'), dec('10.00'))).not.toBeNull();
    });
  });

  /**
   * OS DOIS SILÊNCIOS, que são o coração desta feature: ela erra para o
   * lado de não falar.
   */
  describe('quando fica em silêncio', () => {
    it('SEM COTAÇÃO não sinaliza nada — não há o que comparar', () => {
      // A linha já sai marcada como valorizada a custo, com a razão
      // declarada. Inventar suspeita a partir de um lado só seria pior.
      expect(corporateEventHint(dec('20.00'), null)).toBeNull();
      expect(corporateEventHint(dec('20.00'), undefined)).toBeNull();
    });

    it('razão PERTO de inteira mas fora da tolerância: silêncio, não "quase"', () => {
      // 1,9 não é 2. Um aviso de "quase compatível" espalharia dúvida sem
      // oferecer conclusão nenhuma.
      expect(corporateEventHint(dec('19.00'), dec('10.00'))).toBeNull(); // 1,90
      expect(corporateEventHint(dec('21.00'), dec('10.00'))).toBeNull(); // 2,10
      expect(corporateEventHint(dec('29.00'), dec('10.00'))).toBeNull(); // 2,90
    });

    it('razão que não é inteira nenhuma', () => {
      expect(corporateEventHint(dec('15.00'), dec('10.00'))).toBeNull(); // 1,5
      expect(corporateEventHint(dec('70.00'), dec('10.00'))).toBeNull(); // 7
      expect(corporateEventHint(dec('11.00'), dec('10.00'))).toBeNull(); // 1,1
    });

    it('posição no lucro NÃO sinaliza, mesmo em razão inteira invertida', () => {
      // Um papel que DOBROU dá market/avg = 2, que é a assinatura de um
      // grupamento 2:1 não importado. O sentido inverso ficou de fora
      // exatamente por isso: o alerta cairia na melhor posição da
      // carteira, repetidamente.
      expect(corporateEventHint(dec('10.00'), dec('20.00'))).toBeNull();
      expect(corporateEventHint(dec('10.00'), dec('100.00'))).toBeNull();
    });

    it('preço zerado ou negativo não vira divisão maluca', () => {
      expect(corporateEventHint(dec('0'), dec('10.00'))).toBeNull();
      expect(corporateEventHint(dec('20.00'), dec('0'))).toBeNull();
    });
  });

  /**
   * A FRASE É UMA PERGUNTA. Este bloco existe porque o risco central da
   * feature não é o cálculo, é o TOM: a mesma razão sai de um
   * desdobramento não lançado e de uma queda de verdade, então um texto
   * afirmativo estaria errado metade das vezes.
   */
  describe('o texto nunca soa como diagnóstico', () => {
    const hint = corporateEventHint(dec('20.00'), dec('10.00'))!;

    it('diz com o que a diferença é COMPATÍVEL, não o que aconteceu', () => {
      expect(hint.question).toContain('compatível com um desdobramento 1:2');
    });

    it('oferece a explicação alternativa, em vez de esconder', () => {
      expect(hint.question).toContain('pode ser apenas queda do papel');
      expect(hint.question).toContain('os dois casos dão o mesmo número');
    });

    it('manda CONFERIR, e não corrigir', () => {
      expect(hint.question).toMatch(/confira/i);
      expect(hint.question).not.toMatch(/corrija|lance o desdobramento/i);
    });

    it('NÃO AFIRMA que existe evento faltando', () => {
      // A guarda que impede a frase de virar diagnóstico numa reescrita
      // futura: qualquer forma afirmativa reprova.
      expect(hint.question).not.toMatch(
        /há um desdobramento|existe um desdobramento|falta um desdobramento|houve um desdobramento/i,
      );
    });

    it('nomeia a razão observada, para a conta ser conferível', () => {
      // Vírgula decimal: a frase chega à TELA, e o app é inteiro em
      // português. `toFixed` é o formato do contrato e não entra em frase —
      // ver a família "decimal com ponto" em `user-facing-text.spec.ts`.
      expect(hint.question).toContain('2,00x');
      expect(hint.question).not.toContain('2.00x');
    });
  });
});
