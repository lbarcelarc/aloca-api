/**
 * A "lente" de carteira: recorta posições JÁ CALCULADAS pela carteira a que
 * pertencem.
 *
 * Existe como função pura, e fora do PortfolioService, por causa do desenho da
 * Fase 6b: posição é FATO (quantidade e preço médio de um par ativo +
 * custodiante), carteira é RÓTULO ORGANIZACIONAL. O cálculo da posição não
 * pode conhecer o eixo carteira — filtrar operations por carteira antes de
 * calcular fragmentaria preço médio por rótulo. Recortar depois é equivalente
 * e seguro, porque um par pertence a exatamente uma carteira.
 *
 * Manter isso aqui também deixa o grafo de módulos sem ciclo: o módulo do fato
 * (portfolio) não precisa depender do módulo do rótulo (wallets).
 */

/** Identidade de uma posição: o par que a define. */
export function pairKey(assetId: string, custodianId: string): string {
  return `${assetId}|${custodianId}`;
}

interface PositionLike {
  asset: { id: string };
  custodian: { id: string };
}

interface AssignmentLike {
  assetId: string;
  custodianId: string;
  walletId: string;
}

/** Posições atribuídas às `assignments` informadas, inteiras — nunca repartidas. */
export function positionsInWallet<T extends PositionLike>(
  positions: readonly T[],
  assignments: readonly AssignmentLike[],
): T[] {
  const pairs = new Set(
    assignments.map((a) => pairKey(a.assetId, a.custodianId)),
  );
  return positions.filter((p) =>
    pairs.has(pairKey(p.asset.id, p.custodian.id)),
  );
}

/** Carteira de cada par, para agrupar posições por carteira num passe só. */
export function walletIdByPair(
  assignments: readonly AssignmentLike[],
): Map<string, string> {
  return new Map(
    assignments.map((a) => [pairKey(a.assetId, a.custodianId), a.walletId]),
  );
}
