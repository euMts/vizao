// The node renderer has its own stacking context, so these ranks stay local to cards.
export function cardLayerRanks(order: readonly string[]): ReadonlyMap<string, number> {
  return new Map(order.map((id, index) => [id, index]));
}
