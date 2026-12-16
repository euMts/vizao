import { expandGroups } from "../domain/groups";
import {
  descendantsOf, isEffectivelyLocked, nodesById, parentChain,
} from "../domain/membership";
import type { DiagramNode, Point } from "../domain/schema";
import { getNodeBounds, type Bounds } from "./primitives";

export const alignModes = ["left", "horizontal-center", "right", "top", "vertical-center", "bottom"] as const;
export const distributeModes = ["horizontal", "vertical"] as const;
export type AlignMode = (typeof alignModes)[number];
export type DistributeMode = (typeof distributeModes)[number];

type Unit = { id: string; members: DiagramNode[]; bounds: Bounds };

function union(boxes: Bounds[]): Bounds {
  return {
    left: Math.min(...boxes.map(({ left }) => left)),
    right: Math.max(...boxes.map(({ right }) => right)),
    top: Math.min(...boxes.map(({ top }) => top)),
    bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
  };
}

/** Selected roots, with each group and each container subtree counted once. Locked units are omitted. */
export function arrangeUnits(nodes: readonly DiagramNode[], ids: readonly string[]): Unit[] {
  const selected = expandGroups(nodes, ids);
  const byId = nodesById(nodes);
  const roots = [...selected].filter((id) => byId.has(id) && !parentChain(byId, id).some((parent) => selected.has(parent)));
  const groups = new Map<string, string[]>();
  const singles: string[] = [];
  for (const id of roots) {
    const groupId = byId.get(id)?.groupId;
    if (!groupId) singles.push(id);
    else groups.set(groupId, [...(groups.get(groupId) ?? []), id]);
  }
  const units: Unit[] = [];
  const push = (memberIds: string[]) => {
    const members = [...new Map(memberIds.flatMap((id) => {
      const node = byId.get(id);
      return node ? [node, ...descendantsOf(nodes, [id])] : [];
    }).map((node) => [node.id, node])).values()];
    if (!members.length || members.some((node) => isEffectivelyLocked(nodes, node.id))) return;
    units.push({
      id: members.map((node) => node.id).sort()[0],
      members,
      bounds: union(members.map(getNodeBounds)),
    });
  };
  for (const memberIds of groups.values()) push(memberIds);
  for (const id of singles) push([id]);
  return units.sort((a, b) => a.id < b.id ? -1 : 1);
}

function positionsFor(units: readonly Unit[], deltaOf: (unit: Unit) => Point) {
  const positions = new Map<string, Point>();
  for (const unit of units) {
    const delta = deltaOf(unit);
    if (Math.abs(delta.x) < 1e-6 && Math.abs(delta.y) < 1e-6) continue;
    for (const member of unit.members) {
      positions.set(member.id, { x: member.position.x + delta.x, y: member.position.y + delta.y });
    }
  }
  return positions.size ? positions : null;
}

export function alignNodePositions(nodes: readonly DiagramNode[], ids: readonly string[], mode: AlignMode) {
  const units = arrangeUnits(nodes, ids);
  if (units.length < 2) return null;
  const bounds = union(units.map((unit) => unit.bounds));
  const horizontal = mode === "left" || mode === "horizontal-center" || mode === "right";
  return positionsFor(units, (unit) => {
    if (horizontal) {
      const target = mode === "left" ? bounds.left : mode === "right" ? bounds.right : (bounds.left + bounds.right) / 2;
      const current = mode === "left" ? unit.bounds.left : mode === "right" ? unit.bounds.right : (unit.bounds.left + unit.bounds.right) / 2;
      return { x: target - current, y: 0 };
    }
    const target = mode === "top" ? bounds.top : mode === "bottom" ? bounds.bottom : (bounds.top + bounds.bottom) / 2;
    const current = mode === "top" ? unit.bounds.top : mode === "bottom" ? unit.bounds.bottom : (unit.bounds.top + unit.bounds.bottom) / 2;
    return { x: 0, y: target - current };
  });
}

export function distributeNodePositions(nodes: readonly DiagramNode[], ids: readonly string[], mode: DistributeMode) {
  const units = arrangeUnits(nodes, ids);
  if (units.length < 3) return { positions: null, blocked: false };
  const horizontal = mode === "horizontal";
  const ordered = [...units].sort((a, b) => {
    const delta = horizontal ? a.bounds.left - b.bounds.left : a.bounds.top - b.bounds.top;
    return delta || (a.id < b.id ? -1 : 1);
  });
  const start = (unit: Unit) => horizontal ? unit.bounds.left : unit.bounds.top;
  const end = (unit: Unit) => horizontal ? unit.bounds.right : unit.bounds.bottom;
  const span = (unit: Unit) => end(unit) - start(unit);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const middle = ordered.slice(1, -1);
  const gap = (start(last) - end(first) - middle.reduce((total, unit) => total + span(unit), 0)) / (ordered.length - 1);
  if (gap < -1e-6) return { positions: null, blocked: true };
  let cursor = end(first) + gap;
  const shifts = new Map<string, number>();
  for (const unit of middle) {
    shifts.set(unit.id, cursor - start(unit));
    cursor += span(unit) + gap;
  }
  return {
    blocked: false,
    positions: positionsFor(ordered, (unit) => {
      const delta = shifts.get(unit.id) ?? 0;
      return horizontal ? { x: delta, y: 0 } : { x: 0, y: delta };
    }),
  };
}
