import { RELOGIO_DA_SUITE } from './test-setup';

/**
 * A GUARDA DO RELÓGIO — ela existe porque o congelamento vive em
 * CONFIGURAÇÃO.
 *
 * ⚠️ Apagar `setupFilesAfterEnv` do `package.json` **não deixa rastro em código
 * nenhum**: nenhum import quebra, nenhum tipo reclama, e a suíte volta a rodar
 * no calendário de verdade em silêncio — para amanhecer vermelha meses depois,
 * num dia arbitrário, em testes que ninguém tocou. É o mesmo motivo pelo qual o
 * `aloca-web` tem a irmã desta guarda, e lá ela foi escrita DEPOIS do prejuízo.
 *
 * Confirmado por mutação: removido o `setupFilesAfterEnv`, os testes abaixo
 * caem.
 */
describe('o relógio da suíte', () => {
  it('está congelado no ponto declarado', () => {
    const agora = new Date();

    // ⚠️ O DIA, e não o milissegundo: `advanceTimers: true` faz o relógio ANDAR
    // a partir do ponto, então travar o instante tornaria esta guarda flocada
    // por construção — ela reprovaria por causa do tempo que a própria suíte
    // levou para chegar aqui.
    expect(agora.getFullYear()).toBe(RELOGIO_DA_SUITE.getFullYear());
    expect(agora.getMonth()).toBe(RELOGIO_DA_SUITE.getMonth());
    expect(agora.getDate()).toBe(RELOGIO_DA_SUITE.getDate());
  });

  it('vale para `Date.now()` também, e não só para o construtor', () => {
    // Código de produção lê o relógio pelas duas portas.
    expect(new Date(Date.now()).getDate()).toBe(RELOGIO_DA_SUITE.getDate());
  });

  /**
   * ⚠️ **A PRIMEIRA VERSÃO DESTE TESTE PASSAVA COM OS TIMERS FALSIFICADOS.**
   *
   * Ela usava `jest.isMockFunction(setTimeout)`, e a medição mostrou que isso
   * é `false` nos DOIS casos — o `@sinonjs/fake-timers` não instala um mock do
   * Jest, ele troca a função. Era um teste com nome de garantia que não olhava
   * para nada, a forma vazia que este projeto cataloga.
   *
   * O discriminador MEDIDO é a propriedade `clock`, que o fake-timers pendura
   * na função trocada: ausente com só `Date` falsificado, presente quando os
   * timers entram.
   */
  it('⚠️ SÓ `Date` é falsificado — os timers ficam de fora', () => {
    expect('clock' in setTimeout).toBe(false);
    expect('clock' in setInterval).toBe(false);
    // E o `Date` está mesmo trocado, senão o par acima passaria com
    // falsificação nenhuma ligada.
    expect(new Date().getFullYear()).toBe(RELOGIO_DA_SUITE.getFullYear());
  });

  it('a data é MEIO DE MÊS e MEIO-DIA, e as duas coisas têm razão', () => {
    // Meio de mês para não esbarrar em virada; meio-dia porque
    // `new Date('2026-09-15')` é meia-noite UTC, que em UTC-3 vira o dia 14 —
    // a mesma classe de defeito com outra roupa.
    expect(RELOGIO_DA_SUITE.getDate()).toBeGreaterThan(3);
    expect(RELOGIO_DA_SUITE.getDate()).toBeLessThan(26);
    expect(RELOGIO_DA_SUITE.getHours()).toBe(12);
  });

  it('⚠️ cada teste começa NO PONTO, mesmo depois de outro mexer nos ponteiros', () => {
    // Este teste só prova alguma coisa junto com o seguinte: é o par que
    // exercita o retorno automático.
    expect(new Date().getMonth()).toBe(RELOGIO_DA_SUITE.getMonth());
    jest.setSystemTime(new Date(2027, 0, 20, 12));
    expect(new Date().getFullYear()).toBe(2027);
  });

  it('e o teste seguinte encontra o relógio de volta no ponto', () => {
    expect(new Date().getFullYear()).toBe(RELOGIO_DA_SUITE.getFullYear());
    expect(new Date().getMonth()).toBe(RELOGIO_DA_SUITE.getMonth());
  });
});
