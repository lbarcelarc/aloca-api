import Decimal from 'decimal.js';

/**
 * Rateia o total de uma nota de corretagem entre os negócios dela,
 * PROPORCIONALMENTE ao valor financeiro de cada um.
 *
 * Por que rateio, e por que ele não é um atalho: a corretagem não está no
 * CSV porque está na NOTA, e a nota é por (dia, corretora) — um documento
 * por pregão, com um total só cobrindo todos os negócios daquele dia. A
 * taxa individual de cada negócio **não existe em lugar nenhum**, nem na
 * nota. Distribuir é a única forma possível, inclusive para quem faz à
 * mão numa planilha.
 *
 * Por que proporcional ao valor, e não igual por negócio: a maior parte
 * do custo já É proporcional ao volume por natureza (emolumentos e taxa
 * de liquidação são percentuais). Dividir igualmente cobraria o mesmo de
 * um negócio de R$ 100 e de um de R$ 10.000, empurrando o preço médio de
 * um para cima e o do outro para baixo.
 *
 * O RESÍDUO vai para o último negócio, mesmo desenho de
 * `splitInstallments`: a soma das partes precisa ser exatamente o total da
 * nota, senão sobra ou falta centavo no custo — e custo é o que vira base
 * de cálculo do IR.
 */
export function allocateByValue(total: Decimal, values: Decimal[]): Decimal[] {
  if (values.length === 0) return [];
  if (values.length === 1) return [total];

  const sum = values.reduce((acc, value) => acc.plus(value), new Decimal(0));

  // Volume zero (só pode acontecer com dado inválido, que o parser já
  // rejeita antes): divide igualmente em vez de dividir por zero.
  if (sum.isZero()) {
    const even = total
      .dividedBy(values.length)
      .toDecimalPlaces(2, Decimal.ROUND_DOWN);
    const parts = new Array<Decimal>(values.length - 1).fill(even);
    return [...parts, total.minus(even.times(values.length - 1))];
  }

  const parts = values
    .slice(0, -1)
    .map((value) =>
      total.times(value).dividedBy(sum).toDecimalPlaces(2, Decimal.ROUND_DOWN),
    );
  const allocated = parts.reduce((acc, part) => acc.plus(part), new Decimal(0));

  return [...parts, total.minus(allocated)];
}

/** Chave da nota: um documento por pregão, por corretora. */
export function noteKey(date: string, institution: string): string {
  return `${date}|${institution.trim().toLowerCase()}`;
}
