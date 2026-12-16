import type { Diagram } from "./schema";

export type NodeOrderOperation = "front" | "forward" | "backward" | "back";

export function getNodeOrder(diagram: Pick<Diagram, "nodes" | "nodeOrder">): readonly string[] {
  return diagram.nodeOrder ?? diagram.nodes.map(({ id }) => id);
}

/** Place the selection immediately in front of or behind another card, preserving relative order. */
export function placeNodes(order: readonly string[], selected: ReadonlySet<string>, targetId: string, inFront: boolean): readonly string[] {
  if (selected.has(targetId)) return order;
  const picked = order.filter((id) => selected.has(id));
  const rest = order.filter((id) => !selected.has(id));
  const index = rest.indexOf(targetId);
  if (!picked.length || index < 0) return order;
  const at = inFront ? index + 1 : index;
  const next = [...rest.slice(0, at), ...picked, ...rest.slice(at)];
  return next.some((id, position) => id !== order[position]) ? next : order;
}

export function reorderNodes(order: readonly string[], selected: ReadonlySet<string>, operation: NodeOrderOperation): readonly string[] {
  let next: string[];
  if (operation === "front" || operation === "back") {
    const picked = order.filter((id) => selected.has(id));
    const rest = order.filter((id) => !selected.has(id));
    next = operation === "front" ? [...rest, ...picked] : [...picked, ...rest];
  } else {
    next = [...order];
    // Walk toward the back when advancing and toward the front when receding,
    // so each selected node can cross at most one unselected neighbor.
    const step = operation === "forward" ? 1 : -1;
    for (let i = step > 0 ? next.length - 2 : 1; i >= 0 && i < next.length; i -= step) {
      const neighbor = i + step;
      if (selected.has(next[i]) && !selected.has(next[neighbor])) [next[i], next[neighbor]] = [next[neighbor], next[i]];
    }
  }
  return next.some((id, index) => id !== order[index]) ? next : order;
}
