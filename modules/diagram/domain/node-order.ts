import type { Diagram } from "./schema";

export type NodeOrderOperation = "front" | "forward" | "backward" | "back";

export function getNodeOrder(diagram: Pick<Diagram, "nodes" | "nodeOrder">): readonly string[] {
  return diagram.nodeOrder ?? diagram.nodes.map(({ id }) => id);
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
