/**
 * COMO DATA E PLURAL SAEM EM TEXTO DE USUÁRIO.
 *
 * ---
 * POR QUE ISTO EXISTE
 *
 * As mensagens desta API chegam à TELA — o `aloca-web` renderiza `message`,
 * `note`, `answers`, `doesNotAnswer` e companhia **como vieram**, e essa é a
 * regra da casa: a frase não é reescrita em dois lugares. A consequência é
 * que tudo o que a frase carrega também chega à tela, inclusive o formato.
 *
 * Medido na produção em 30/08/2026, num app inteiro em português: o aviso de
 * cobertura dizia *"não pôde(ram) ser apurada(s) até 2026-08-30: a série está
 * publicada até 2026-08-27"*, a duas linhas de datas escritas 30/08/2026. E
 * a recusa do mês aberto dizia *"O mês 2026-08 ainda não fechou"* logo abaixo
 * de um seletor escrito "Agosto de 2026".
 *
 * A data ISO é o formato do CONTRATO — `referenceMonth`, `priceAsOf`,
 * `cutoff` viajam assim porque é o que não tem ambiguidade entre máquinas.
 * O erro nunca foi o campo: foi interpolar o campo dentro de uma frase.
 *
 * ---
 * O PLURAL ENTRE PARÊNTESES É A MESMA DOENÇA
 *
 * `posição(ões)`, `entrou(aram)`, `não pôde(ram) ser apurada(s)` — quatro
 * parênteses numa frase, para UM item. Quem escreveu tinha a contagem na
 * mão: `${incomplete}` está na mesma linha. O parêntese não é economia de
 * espaço, é a decisão de não usar o número que já se tem.
 */

const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

/** `2026-08-30` (ou um `Date`) vira `30/08/2026`. */
export function dataBr(valor: string | Date): string {
  const iso = typeof valor === 'string' ? valor : valor.toISOString();
  const [ano, mes, dia] = iso.slice(0, 10).split('-');
  if (!ano || !mes || !dia) return iso;
  return `${dia}/${mes}/${ano}`;
}

/**
 * `2026-08` ou `2026-08-01` vira `agosto de 2026`.
 *
 * Minúsculo porque o uso é dentro de frase ("o mês de agosto de 2026 ainda
 * não fechou"). Quem precisa de início de período capitaliza no lugar.
 */
export function mesBr(valor: string | Date): string {
  const iso = typeof valor === 'string' ? valor : valor.toISOString();
  const [ano, mes] = iso.slice(0, 7).split('-');
  const nome = MESES[Number(mes) - 1];
  if (!ano || !nome) return iso;
  return `${nome} de ${ano}`;
}

/**
 * `Decimal(1234.5)` vira `1.234,50`, para ir DENTRO de frase.
 *
 * `casas` é parâmetro porque nem todo decimal em frase é dinheiro: uma razão
 * de preço médio (`2,00x`) sofre da mesma doença e não é um valor monetário.
 *
 * É a mesma doença que a data ISO, e por isso mora neste arquivo: o
 * `toFixed(2)` do `decimal.js` devolve `300.00`, que é o formato do
 * CONTRATO — e o contrato está certo, porque `1234.50` não tem ambiguidade
 * entre máquinas e é assim que o `DecimalSerializerInterceptor` serializa
 * todo valor do payload. O erro nunca foi o campo: é interpolar o campo
 * dentro de uma frase, e a frase chega à tela como veio.
 *
 * Medido em 08/09/2026: o aviso do ganho dizia *"somando R$ 300.00"* num
 * app inteiro em português, ao lado de uma barra rotulada "R$ 300,00" pelo
 * `aloca-web`. Mesmo número, duas grafias, na mesma tela.
 *
 * NÃO devolve o "R$": o símbolo é da frase, não do número, e embuti-lo
 * impediria de escrever "de R$ 300,00 a R$ 500,00" sem repetição.
 */
export function decimalBr(
  valor: { toFixed(casas: number): string },
  casas = 2,
): string {
  const [inteiro, decimais] = valor.toFixed(casas).split('.');
  const negativo = inteiro.startsWith('-');
  const digitos = negativo ? inteiro.slice(1) : inteiro;
  const comMilhar = digitos.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sinal = negativo ? '-' : '';
  return decimais ? `${sinal}${comMilhar},${decimais}` : `${sinal}${comMilhar}`;
}

/**
 * `decimalBr` com as 2 casas do dinheiro.
 *
 * Existe como nome próprio, e não como `decimalBr(v, 2)` espalhado, porque
 * o nome declara a INTENÇÃO no ponto de uso: quem lê `dinheiroBr(saldo)`
 * sabe que aquilo é dinheiro, e quem for mexer na escala do dinheiro tem um
 * lugar só para mexer. `decimalBr` fica para o que NÃO é dinheiro — uma
 * razão, um multiplicador —, onde chamar de "dinheiro" seria mentira.
 */
export function dinheiroBr(valor: { toFixed(casas: number): string }): string {
  return decimalBr(valor, 2);
}

/** `mesBr` com a inicial maiúscula, para começo de frase. */
export function MesBr(valor: string | Date): string {
  const texto = mesBr(valor);
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/**
 * Concorda o substantivo com a contagem, e devolve os dois juntos.
 *
 * `contar(1, 'posição', 'posições')` → `'1 posição'`
 * `contar(3, 'posição', 'posições')` → `'3 posições'`
 *
 * Devolver o número junto é de propósito: separá-los devolveria a chance de
 * escrever `${n} ${plural(n)}` numa e `${n} posição(ões)` na outra.
 */
export function contar(
  quantidade: number,
  singular: string,
  plural: string,
): string {
  return `${quantidade} ${quantidade === 1 ? singular : plural}`;
}

/** A forma verbal/adjetiva que concorda com a contagem, sem repetir o número. */
export function concordar(
  quantidade: number,
  singular: string,
  plural: string,
): string {
  return quantidade === 1 ? singular : plural;
}
