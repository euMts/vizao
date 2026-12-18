import { getNodeOrder } from "@/modules/diagram/domain/node-order";
import type { Diagram } from "@/modules/diagram/domain/schema";
import { shapes } from "@/modules/diagram/domain/shapes";

export function summarizeChanges(before: Diagram, after: Diagram) {
  const lines: string[] = [];
  const groups = [
    { before: before.nodes, after: after.nodes, noun: "card" },
    { before: before.edges, after: after.edges, noun: "connection" },
  ];
  for (const group of groups) {
    const previous = new Map(group.before.map((item) => [item.id, JSON.stringify(item)]));
    const next = new Set(group.after.map((item) => item.id));
    const added = group.after.filter((item) => !previous.has(item.id));
    const updated = group.after.filter((item) => previous.has(item.id) && previous.get(item.id) !== JSON.stringify(item));
    const removed = group.before.filter((item) => !next.has(item.id));
    for (const [verb, count] of [["Added", added.length], ["Updated", updated.length], ["Removed", removed.length]] as const) {
      if (count) lines.push(`${verb} ${count} ${group.noun}${count === 1 ? "" : "s"}.`);
    }
  }
  const beforeIds = new Set(before.nodes.map(({ id }) => id));
  const afterIds = new Set(after.nodes.map(({ id }) => id));
  if (JSON.stringify(getNodeOrder(before).filter((id) => afterIds.has(id))) !==
      JSON.stringify(getNodeOrder(after).filter((id) => beforeIds.has(id)))) lines.push("Updated layer order.");
  return lines;
}

export function describeFallback(label: string, type: keyof typeof shapes) {
  return `${label} uses the generic ${shapes[type].name} shape.`;
}
