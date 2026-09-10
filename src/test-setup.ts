/**
 * O RELÓGIO DA SUÍTE É FIXO — 15/09/2026 ao meio-dia local.
 *
 * ---
 * POR QUE ISTO EXISTE
 *
 * Antes daqui a suíte rodava no relógio de verdade, e **três specs congelavam
 * por conta própria, cada um de um jeito** (`auth`, `dashboard` e o do yield on
 * cost). Três improvisações da mesma coisa é o sinal de que faltava a coisa.
 *
 * O risco não é teórico: é exatamente o defeito que o `aloca-web` pagou em
 * 01/09/2026, quando quatro testes amanheceram vermelhos sem uma linha de
 * código ter mudado — fixture congelada num CALENDÁRIO, não numa redação. Lá
 * custou semanas de vermelho lido como ruído de fundo, e **falha pré-existente
 * é exatamente como uma regressão de verdade passa despercebida**. Aqui ainda
 * não custou nada, e é por isso que é a hora.
 *
 * A superfície medida em 10/09/2026: **75 arquivos citando datas de 2026** e
 * várias fontes lendo `new Date()` — `isClosedMonth`, a janela do yield on
 * cost, o mês anterior do dashboard, a expiração de refresh token. Os três que
 * quebrariam primeiro eram os que já congelavam; os outros não são imunes, são
 * sortudos.
 *
 * ---
 * A DATA, E O CRITÉRIO QUE A ESCOLHEU
 *
 * **Meio de mês** para não esbarrar em virada, e **meio-dia** porque
 * `new Date('2026-09-15')` é meia-noite UTC — que em UTC-3 vira 14/09, a mesma
 * classe de defeito com outra roupa.
 *
 * **Setembro de 2026** porque as fixtures da suíte tratam agosto de 2026 como
 * mês FECHADO, e `isClosedMonth` decide captura de snapshot e recorte de
 * apuração. Uma data dentro de agosto tornaria agosto aberto e trocaria o
 * comportamento de dezenas de testes — o congelamento precisa preservar o que
 * a suíte já assume, não redefini-lo.
 *
 * ---
 * TRÊS DETALHES QUE NÃO DEVEM SER DESFEITOS
 *
 * 1. **SÓ `Date` É FALSIFICADO**, e o `doNotFake` abaixo lista tudo o que o
 *    Jest sabe falsificar MENOS ele.
 *
 *    ⚠️ **A razão NÃO é "senão a suíte pendura" — isso foi medido e é FALSO
 *    aqui.** Com `doNotFake: []` os 1005 testes passam. A frase veio do
 *    `aloca-web`, onde o Angular depende mesmo de `setTimeout`, e eu a portei
 *    sem medir; fica registrada corrigida para ninguém repetir a suposição.
 *
 *    A razão real é RAIO: o congelamento precisa de `Date` e de mais nada, e
 *    falsificar catorze APIs para usar uma troca o comportamento de todo
 *    `await` da suíte por nada em troca. Passar hoje não é o mesmo que ser
 *    seguro amanhã — a próxima dependência que agende trabalho passaria a
 *    rodar sob um relógio parado, e o sintoma disso é a suíte pendurando sem
 *    mensagem.
 * 2. **`advanceTimers: true`**, então o relógio PARTE deste ponto e anda com o
 *    tempo real. Por isso a guarda afere o DIA e não o milissegundo — travar o
 *    milissegundo tornaria a guarda flocada por construção.
 * 3. **É `setupFilesAfterEnv`, e o congelamento roda no TOPO do módulo.** Os
 *    módulos de setup são avaliados ANTES do corpo do arquivo de teste, e há
 *    spec que calcula data no topo do próprio módulo — com o congelamento
 *    dentro de um hook, ele veria o relógio real e o componente veria o falso.
 *    É a mesma armadilha que o `aloca-web` documenta em `test-setup.ts`.
 */
export const RELOGIO_DA_SUITE = new Date(2026, 8, 15, 12, 0, 0);

/** Tudo o que o Jest sabe falsificar, menos `Date`. */
const NAO_FALSIFICAR = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const;

jest.useFakeTimers({
  doNotFake: [...NAO_FALSIFICAR],
  now: RELOGIO_DA_SUITE,
  advanceTimers: true,
});

/**
 * ⚠️ **CADA TESTE COMEÇA NO PONTO**, e isto é o que torna seguro um teste
 * mexer nos ponteiros.
 *
 * Sem ele, quem chamasse `jest.setSystemTime` para exercitar uma virada de mês
 * deixaria o relógio adiantado para todos os testes seguintes DO ARQUIVO — e o
 * conserto improvisado para isso era `jest.useRealTimers()` num `finally`, que
 * é pior: ele não adianta o relógio, **descongela**, e a partir dali o arquivo
 * volta a rodar no calendário de verdade sem nada denunciando.
 *
 * Com isto, mover os ponteiros passa a ser uma linha e o retorno é automático.
 */
beforeEach(() => {
  jest.setSystemTime(RELOGIO_DA_SUITE);
});
