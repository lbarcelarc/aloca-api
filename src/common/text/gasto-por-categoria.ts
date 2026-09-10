/**
 * O QUE O GASTO POR CATEGORIA NÃO RESPONDE — uma frase, dois consumidores.
 *
 * `BudgetsService.findForMonth` e `TransactionsService.buildByCategory` somam
 * a MESMA coisa desde 10/09/2026: despesa daquela categoria naquele mês,
 * selecionando o tipo. Antes disso eles discordavam, e só um declarava a
 * lacuna — o que era pior que os dois errarem juntos, porque quem confiava no
 * campo que declara concluía que o outro estava certo.
 *
 * ⚠️ **A frase mora aqui porque duas cópias divergem, e isso foi MEDIDO — na
 * mesma sessão em que foram escritas.** Uma dizia "a fatia dela fica
 * superestimada" e a outra "o gasto dela fica superestimado": duas palavras
 * de diferença, nascidas de copiar em vez de compartilhar, num texto que
 * chega à TELA como veio. O teste de concordância pegou.
 *
 * ⚠️ **A ressalva do MÊS FUTURO não entra aqui, e o corte é o que importa.**
 * Ela chegou a entrar no orçamento e foi vista medindo a tela: no mês
 * corrente afirmava algo que não valia para aquele mês, e no mês futuro
 * repetia, em nota de rodapé, o aviso que a tela já dá em destaque ao lado do
 * seletor. Este campo diz o que a SOMA deixa de fora — vale em qualquer mês.
 * Que o mês pedido ainda não chegou é sobre o RECORTE, e quem sabe qual mês
 * está na tela é a tela.
 */
export const GASTO_POR_CATEGORIA_NAO_RESPONDE = [
  'Só despesa: um estorno lançado como receita não reduz a categoria em que ' +
    'a compra entrou, então o gasto dela fica superestimado.',
  'Lançamentos cancelados não entram na soma.',
  'Transferência não aparece: ela não é gasto, e não tem categoria.',
].join(' ');
