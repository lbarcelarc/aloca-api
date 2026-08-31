import { ConflictException } from '@nestjs/common';

/**
 * O 409 DIZ QUAL CAMPO ERROU — e quando não há campo, diz isso também.
 *
 * ---
 * O DEFEITO QUE ISTO FECHA
 *
 * O `aloca-web` precisa saber em qual controle do formulário pendurar a
 * mensagem. Sem essa informação no corpo, ele a adivinhava pela REDAÇÃO:
 *
 *     const field = message.includes('saldo inicial')
 *       ? 'initialBalance'
 *       : 'name';
 *
 * Funcionava, e é a mesma dependência de redação que já falhou duas vezes
 * nesta base — a classificação da recusa do snapshot (`/backfill de
 * MARKET/`, frase que sumiu da API) e o `/paga|PENDING/` dos lançamentos,
 * que não casava "já pago" e ficou meio morto sem ninguém notar. Aqui o
 * custo de falhar é pior que uma frase sem complemento: o erro aparece
 * pendurado no campo ERRADO, apontando para um input que está correto.
 *
 * `field` é vocabulário de contrato num CAMPO, não numa frase — a mesma
 * separação que tirou a data ISO da prosa e a deixou em `referenceMonth`.
 * Ele nunca é exibido; é o front que traduz para o rótulo da tela.
 *
 * ---
 * POR QUE UMA FUNÇÃO, E NÃO "lembre de passar o campo"
 *
 * O parâmetro é OBRIGATÓRIO. Esquecer não compila, e é isso que faz a
 * convenção valer para o 409 que ainda não foi escrito — a alternativa era
 * disciplina, que é exatamente o que produziu a heurística de redação.
 *
 * O corpo é montado inteiro aqui porque o Nest SUBSTITUI a resposta quando
 * recebe objeto: `new ConflictException({ message, field })` devolve
 * `{message, field}` e PERDE `error` e `statusCode`, que todo outro erro
 * da API tem. Medido em 31/08/2026.
 */
export interface ConflictBody {
  message: string;
  error: 'Conflict';
  statusCode: 409;
  /**
   * Campo do payload que causou o conflito, ou `null` quando o conflito é
   * com o ESTADO do recurso e não com um valor enviado.
   */
  field: string | null;
}

/**
 * OS CONFLITOS QUE NÃO TÊM CAMPO CULPADO, nomeados um a um.
 *
 * Excluir uma conta que tem lançamento, arquivar uma que tem saldo, gravar
 * a série com evento corporativo faltando: em nenhum deles existe um campo
 * do formulário para apontar. Um `DELETE` sequer tem corpo.
 *
 * Nesses casos `field` é `null`, e é a resposta HONESTA — inventar
 * `field: 'name'` para satisfazer a convenção poria o erro sobre um input
 * que está certo, que é pior do que não apontar nada.
 *
 * A união abaixo é a LISTA NOMEADA: `null` não é um valor que se escreve à
 * mão, é o retorno de `semCampo(motivo)`, e motivo novo exige acrescentar
 * uma entrada aqui. Um 409 sem campo passa a ser uma decisão registrada,
 * nunca um silêncio — e o compilador é quem cobra, não a revisão.
 */
export type MotivoSemCampo =
  /** O recurso tem histórico e por isso não pode ser excluído/arquivado. */
  | 'tem-historico'
  /** Conta com saldo: arquivar sumiria com dinheiro do consolidado. */
  | 'conta-com-saldo'
  /** Cadastro padrão da conta, que o usuário não criou e não remove. */
  | 'cadastro-padrao'
  /** A linha pertence a uma operação de investimento e não se edita aqui. */
  | 'linha-de-operacao'
  /** Falta evento corporativo lançado para a série a mercado fechar. */
  | 'evento-corporativo-faltando'
  /** A série do indexador ainda não cobre o período pedido. */
  | 'serie-incompleta'
  /** A ação já foi aplicada: o lote pedido já estava desfeito. */
  | 'estado-ja-aplicado'
  /** Desfazer deixaria o ledger inconsistente (venda sem custódia). */
  | 'quebraria-o-ledger';

/**
 * Marca um 409 como legitimamente sem campo culpado.
 *
 * Devolve `null` — o mesmo que iria no corpo — mas em código é uma chamada
 * com motivo, que a guarda encontra e o leitor entende sem sair da linha.
 */
export function semCampo(_motivo: MotivoSemCampo): null {
  return null;
}

/**
 * Um 409 com o campo culpado declarado.
 *
 * @param field nome do campo do payload, ou `semCampo(motivo)` quando o
 *              conflito é de estado.
 */
export function conflict(
  message: string,
  field: string | null,
): ConflictException {
  const body: ConflictBody = {
    message,
    error: 'Conflict',
    statusCode: 409,
    field,
  };
  return new ConflictException(body);
}
