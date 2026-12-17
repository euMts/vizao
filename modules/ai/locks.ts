export type Lease = { runId: string; leaseUntil: string };

export function nextHolders(holders: readonly Lease[], now: string, candidate: Lease, max: number) {
  const active = holders.filter((holder) => holder.leaseUntil > now && holder.runId !== candidate.runId);
  if (active.length >= max) return { holders: active, acquired: false as const };
  return { holders: [...active, candidate], acquired: true as const };
}

export function withoutHolder(holders: readonly Lease[], runId: string) {
  return holders.filter((holder) => holder.runId !== runId);
}
