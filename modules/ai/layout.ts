import { arrangeUnits } from "@/modules/diagram/geometry/arrange";
import { getNodeBounds, type Bounds } from "@/modules/diagram/geometry/primitives";
import { isEffectivelyHidden, isEffectivelyLocked, nodesById, parentChain } from "@/modules/diagram/domain/membership";
import type { DiagramEdge, DiagramNode, Point, Size } from "@/modules/diagram/domain/schema";

export const layoutStrategies = ["horizontal", "vertical", "grid", "hierarchical", "incremental"] as const;
export type LayoutStrategy = (typeof layoutStrategies)[number];

const defaultGap = 48;

function overlaps(a: Bounds, b: Bounds, gap: number) {
  return a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;
}

export function findFreeOrigin(nodes: readonly DiagramNode[], size: Size, gap = defaultGap): Point {
  const visible = nodes.filter((node) => !node.hidden && !isEffectivelyHidden(nodes, node.id));
  if (!visible.length) return { x: 80, y: 80 };
  const boxes = visible.map(getNodeBounds);
  const right = Math.max(...boxes.map((box) => box.right));
  const top = Math.min(...boxes.map((box) => box.top));
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const origin = { x: Math.round(right + gap), y: Math.round(top + attempt * (size.height + gap)) };
    const candidate = { left: origin.x, top: origin.y, right: origin.x + size.width, bottom: origin.y + size.height };
    if (!boxes.some((box) => overlaps(box, candidate, gap))) return origin;
  }
  return { x: Math.round(right + gap), y: Math.round(top) };
}

type Placed = { id: string; left: number; top: number; width: number; height: number };

function placeUnits(nodes: readonly DiagramNode[], ids: readonly string[], strategy: LayoutStrategy, gap: number, edges: readonly DiagramEdge[], compact = false, stagger = 0) {
  const hidden = ids.filter((id) => nodes.some((node) => node.id === id) && isEffectivelyHidden(nodes, id));
  const locked = ids.filter((id) => nodes.some((node) => node.id === id) && isEffectivelyLocked(nodes, id));
  const units = arrangeUnits(nodes, ids.filter((id) => !hidden.includes(id)));
  const skipped = [...new Set([...hidden, ...locked])];
  if (!units.length) return { positions: new Map<string, Point>(), skipped, note: skipped.length ? "Locked and hidden cards were left in place." : undefined };
  const anchorLeft = Math.min(...units.map((unit) => unit.bounds.left));
  const anchorTop = Math.min(...units.map((unit) => unit.bounds.top));
  let note: string | undefined;
  let placed: Placed[];
  if (strategy === "vertical") {
    let cursor = anchorTop;
    placed = [...units].sort((a, b) => a.bounds.top - b.bounds.top || (a.id < b.id ? -1 : 1)).map((unit) => {
      const row = { id: unit.id, left: anchorLeft, top: cursor, width: unit.bounds.right - unit.bounds.left, height: unit.bounds.bottom - unit.bounds.top };
      cursor += row.height + gap;
      return row;
    });
  } else if (strategy === "grid") {
    const columns = Math.ceil(Math.sqrt(units.length));
    const ordered = [...units].sort((a, b) => a.bounds.top - b.bounds.top || a.bounds.left - b.bounds.left || (a.id < b.id ? -1 : 1));
    const cellWidth = Math.max(...ordered.map((unit) => unit.bounds.right - unit.bounds.left));
    const cellHeight = Math.max(...ordered.map((unit) => unit.bounds.bottom - unit.bounds.top));
    placed = ordered.map((unit, index) => ({
      id: unit.id,
      left: anchorLeft + (index % columns) * (cellWidth + gap),
      top: anchorTop + Math.floor(index / columns) * (cellHeight + gap),
      width: unit.bounds.right - unit.bounds.left,
      height: unit.bounds.bottom - unit.bounds.top,
    }));
  } else if (strategy === "hierarchical") {
    const byMember = new Map(units.flatMap((unit) => unit.members.map((member) => [member.id, unit.bounds] as const)));
    let horizontal = 0;
    let vertical = 0;
    for (const edge of edges) {
      if (edge.source.kind !== "attached" || edge.target.kind !== "attached") continue;
      const a = byMember.get(edge.source.nodeId);
      const b = byMember.get(edge.target.nodeId);
      if (!a || !b || a === b) continue;
      const dx = Math.abs((a.left + a.right - b.left - b.right) / 2);
      const dy = Math.abs((a.top + a.bottom - b.top - b.bottom) / 2);
      horizontal += dx > dy ? 1 : 0;
      vertical += dy > dx ? 1 : 0;
    }
    const transpose = vertical > horizontal * 2 && vertical >= 2;
    const oriented = transpose ? units.map((unit) => ({ ...unit, bounds: { left: unit.bounds.top, right: unit.bounds.bottom, top: unit.bounds.left, bottom: unit.bounds.right } })) : units;
    const result = hierarchical(oriented, edges, transpose ? anchorTop : anchorLeft, transpose ? anchorLeft : anchorTop, gap, compact, stagger);
    placed = transpose ? result.placed.map((item) => ({ id: item.id, left: item.top, top: item.left, width: item.height, height: item.width })) : result.placed;
    note = result.note;
  } else if (strategy === "incremental") {
    placed = incremental(nodes, units, gap);
  } else {
    let cursor = anchorLeft;
    placed = [...units].sort((a, b) => a.bounds.left - b.bounds.left || (a.id < b.id ? -1 : 1)).map((unit) => {
      const row = { id: unit.id, left: cursor, top: anchorTop, width: unit.bounds.right - unit.bounds.left, height: unit.bounds.bottom - unit.bounds.top };
      cursor += row.width + gap;
      return row;
    });
  }
  const positions = new Map<string, Point>();
  for (const unit of units) {
    const target = placed.find((item) => item.id === unit.id);
    if (!target) continue;
    const dx = target.left - unit.bounds.left;
    const dy = target.top - unit.bounds.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    for (const member of unit.members) {
      positions.set(member.id, { x: Math.round(member.position.x + dx), y: Math.round(member.position.y + dy) });
    }
  }
  return { positions, skipped, note };
}

function hierarchical(units: ReturnType<typeof arrangeUnits>, edges: readonly DiagramEdge[], left: number, top: number, gap: number, compact: boolean, stagger: number) {
  const unitOf = new Map<string, string>();
  for (const unit of units) for (const member of unit.members) unitOf.set(member.id, unit.id);
  const incoming = new Map<string, string[]>();
  for (const unit of units) incoming.set(unit.id, []);
  for (const edge of edges) {
    if (edge.source.kind !== "attached" || edge.target.kind !== "attached") continue;
    const from = unitOf.get(edge.source.nodeId);
    const to = unitOf.get(edge.target.nodeId);
    if (!from || !to || from === to || incoming.get(to)?.includes(from)) continue;
    incoming.get(to)?.push(from);
  }
  const rank = new Map<string, number>();
  const visiting = new Set<string>();
  let cyclic = false;
  const visit = (id: string): number => {
    const known = rank.get(id);
    if (known != null) return known;
    if (visiting.has(id)) {
      cyclic = true;
      return 0;
    }
    visiting.add(id);
    const best = Math.max(0, ...(incoming.get(id) ?? []).map((parent) => visit(parent) + 1));
    visiting.delete(id);
    rank.set(id, best);
    return best;
  };
  for (const unit of units) visit(unit.id);
  const columns = new Map<number, typeof units>();
  for (const unit of units) {
    const column = rank.get(unit.id) ?? 0;
    columns.set(column, [...(columns.get(column) ?? []), unit]);
  }
  const centers = new Map(units.map((unit) => [unit.id, (unit.bounds.top + unit.bounds.bottom) / 2]));
  const outgoing = new Map<string, string[]>();
  for (const [target, sources] of incoming) for (const source of sources) outgoing.set(source, [...(outgoing.get(source) ?? []), target]);
  const relatedCenter = (id: string) => {
    const neighbors = [...(incoming.get(id) ?? []), ...(outgoing.get(id) ?? [])];
    return neighbors.length ? neighbors.reduce((sum, neighbor) => sum + centers.get(neighbor)!, 0) / neighbors.length : centers.get(id)!;
  };
  const placed: Placed[] = [];
  const stackOffsets = new Map<number, number>();
  let cursor = left;
  for (const column of [...columns.keys()].sort((a, b) => a - b)) {
    const columnUnits = [...(columns.get(column) ?? [])].sort((a, b) => relatedCenter(a.id) - relatedCenter(b.id) || centers.get(a.id)! - centers.get(b.id)! || a.id.localeCompare(b.id));
    const rows = compact && columnUnits.length > 3 ? Math.ceil(Math.sqrt(columnUnits.length)) : columnUnits.length;
    const cellWidth = Math.max(...columnUnits.map((unit) => unit.bounds.right - unit.bounds.left));
    for (let offset = 0; offset < columnUnits.length; offset += rows) {
      const stack = columnUnits.slice(offset, offset + rows);
      stackOffsets.set(cursor + cellWidth / 2, offset ? stagger : 0);
      let y = top;
      for (const unit of stack) {
        const width = unit.bounds.right - unit.bounds.left;
        const height = unit.bounds.bottom - unit.bounds.top;
        placed.push({ id: unit.id, left: cursor + (cellWidth - width) / 2, top: y, width, height });
        y += height + gap;
      }
      cursor += cellWidth + gap;
    }
  }
  // Align each rank's midpoint with the overall cross-axis midpoint.
  const extent = Math.max(...placed.map((item) => item.top + item.height)) - top;
  for (const x of new Set(placed.map((item) => item.left + item.width / 2))) {
    const stack = placed.filter((item) => item.left + item.width / 2 === x);
    const stackHeight = Math.max(...stack.map((item) => item.top + item.height)) - top;
    stack.forEach((item) => { item.top += (extent - stackHeight) / 2 + (stackOffsets.get(x) ?? 0); });
  }
  return {
    placed,
    note: cyclic ? "A connection cycle was kept. Hierarchical placement followed the longest path that does not loop." : undefined,
  };
}

function freeSpot(boxes: readonly Bounds[], size: Size, gap: number): Point {
  const right = boxes.length ? Math.max(...boxes.map((box) => box.right)) : 80;
  const top = boxes.length ? Math.min(...boxes.map((box) => box.top)) : 80;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const origin = { x: Math.round(right + gap), y: Math.round(top + attempt * (size.height + gap)) };
    const candidate = { left: origin.x, top: origin.y, right: origin.x + size.width, bottom: origin.y + size.height };
    if (!boxes.some((box) => overlaps(box, candidate, gap))) return origin;
  }
  return { x: Math.round(right + gap), y: Math.round(top) };
}

function incremental(nodes: readonly DiagramNode[], units: ReturnType<typeof arrangeUnits>, gap: number) {
  const memberIds = new Set(units.flatMap((unit) => unit.members.map((member) => member.id)));
  const byId = nodesById(nodes);
  const ancestors = new Set([...memberIds].flatMap((id) => parentChain(byId, id)));
  const others = nodes.filter((node) => !memberIds.has(node.id) && !ancestors.has(node.id) && !isEffectivelyHidden(nodes, node.id)).map(getNodeBounds);
  const placed: Placed[] = [];
  const occupied = [...others];
  for (const unit of units) {
    const width = unit.bounds.right - unit.bounds.left;
    const height = unit.bounds.bottom - unit.bounds.top;
    const crowded = units.some((other) => other.id !== unit.id && overlaps(unit.bounds, other.bounds, 0)) || occupied.some((box) => overlaps(unit.bounds, box, 0));
    if (!crowded) {
      placed.push({ id: unit.id, left: unit.bounds.left, top: unit.bounds.top, width, height });
      occupied.push(unit.bounds);
      continue;
    }
    const origin = freeSpot(occupied, { width, height }, gap);
    placed.push({ id: unit.id, left: origin.x, top: origin.y, width, height });
    occupied.push({ left: origin.x, top: origin.y, right: origin.x + width, bottom: origin.y + height });
  }
  return placed;
}

export function layoutPositions(nodes: readonly DiagramNode[], ids: readonly string[], strategy: LayoutStrategy, edges: readonly DiagramEdge[], gap = defaultGap, compact = false, stagger = 0) {
  const spacing = Number.isFinite(gap) ? Math.min(400, Math.max(8, gap)) : defaultGap;
  return placeUnits(nodes, ids, strategy, spacing, edges, compact, stagger);
}
