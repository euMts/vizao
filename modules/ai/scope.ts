import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { descendantsOf, expandedMovePositions } from "@/modules/diagram/domain/membership";
import { expandGroups } from "@/modules/diagram/domain/groups";
import { arrangeUnits } from "@/modules/diagram/geometry/arrange";
import type { Diagram } from "@/modules/diagram/domain/schema";

const outsideScope = "The proposed changes affect elements outside the operation scope. No changes were applied.";

/** Verify that the final document has only the explicitly declared effects.
 * The domain owns dependency cascades, including branch connections. */
export function scopeViolation(initial: Diagram, final: Diagram, operations: readonly DiagramCommand[]): string | null {
  const removals = operations.filter((command) => command.type === "removeElements");
  const nodeIds = new Set(removals.flatMap((command) => command.nodeIds));
  const edgeIds = new Set(removals.flatMap((command) => command.edgeIds));
  // Empty text updates use the domain's existing blank-text removal rule.
  for (const command of operations) {
    if (command.type === "updateNode" && !command.label.trim() && initial.nodes.some((node) => node.id === command.id && node.type === "text")) nodeIds.add(command.id);
  }
  const originalNodes = initial.nodes.filter(({ id }) => nodeIds.has(id)).map(({ id }) => id);
  const originalEdges = initial.edges.filter(({ id }) => edgeIds.has(id)).map(({ id }) => id);
  if (originalNodes.length && originalEdges.length) {
    const incident = editDiagram(initial, { type: "removeElements", nodeIds: originalNodes, edgeIds: [] });
    if (!incident.ok) return outsideScope;
    const surviving = new Set(incident.diagram.edges.map(({ id }) => id));
    if (originalEdges.some((id) => surviving.has(id))) {
      return "The proposed deletion includes connections independent of the requested cards. No changes were applied. Remove independent connections in a separate request.";
    }
  }
  const expected = originalNodes.length || originalEdges.length
    ? editDiagram(initial, { type: "removeElements", nodeIds: originalNodes, edgeIds: originalEdges })
    : { ok: true as const, diagram: initial };
  if (!expected.ok) return outsideScope;
  const finalNodes = new Map(final.nodes.map((node) => [node.id, node]));
  const finalEdges = new Map(final.edges.map((edge) => [edge.id, edge]));
  const createdNodes = new Set(operations.flatMap((command) => command.type === "addNode" || command.type === "wrapNodes" ? [command.node.id] : command.type === "addElements" ? command.nodes.map(({ id }) => id) : []));
  const createdEdges = new Set(operations.flatMap((command) => command.type === "connectPorts" ? [command.edge.id] : command.type === "addElements" ? command.edges.map(({ id }) => id) : []));
  const editedEdges = new Set(operations.flatMap((command) => command.type === "updateEdge" || command.type === "styleEdge" || command.type === "reconnectEdge" || command.type === "reverseEdge" ? [command.id] : []));
  if (expected.diagram.nodes.some(({ id }) => !finalNodes.has(id)) || expected.diagram.edges.some(({ id }) => !finalEdges.has(id))) return outsideScope;
  const initialNodes = new Set(initial.nodes.map(({ id }) => id));
  const initialEdges = new Set(initial.edges.map(({ id }) => id));
  if (final.nodes.some(({ id }) => !initialNodes.has(id) && !createdNodes.has(id)) || final.edges.some(({ id }) => !initialEdges.has(id) && !createdEdges.has(id))) return outsideScope;
  if (expected.diagram.edges.some((edge) => !editedEdges.has(edge.id) && JSON.stringify(edge) !== JSON.stringify(finalEdges.get(edge.id)))) return outsideScope;
  return null;
}

/** Check field-level effects against the domain command's declared targets. */
export function commandEffectsViolation(before: Diagram, after: Diagram, command: DiagramCommand): string | null {
  const allowed = new Map<string, readonly string[]>();
  const permit = (ids: Iterable<string>, fields: readonly string[]) => {
    for (const id of ids) allowed.set(id, fields);
  };
  switch (command.type) {
    case "moveNodes": {
      const positions = new Map(command.positions.map(({ id, position }) => [id, position]));
      permit(expandedMovePositions(before.nodes, positions).keys(), ["position"]);
      for (const { id } of command.parents ?? []) permit([id], ["position", "parentId"]);
      break;
    }
    case "alignNodes":
    case "distributeNodes":
      permit(arrangeUnits(before.nodes, command.ids).flatMap((unit) => unit.members.map(({ id }) => id)), ["position"]);
      break;
    case "resizeNode":
    case "fitText":
      permit([command.id], ["position", "size", "textLayout", "compactTitle"]);
      break;
    case "rotateNode": permit([command.id], ["rotation"]); break;
    case "updateNode": permit([command.id], ["data", "style", "position", "size", "textLayout"]); break;
    case "styleNode": permit([command.id], ["style", "position", "size", "textLayout"]); break;
    case "setNodeType": permit([command.id], ["type", "data", "size", "position", "style", "ports", "rotation", "textLayout", "compactTitle"]); break;
    case "setParent": permit(command.ids, ["parentId"]); break;
    case "wrapNodes":
      permit([...command.ids, ...descendantsOf(before.nodes, command.ids).map(({ id }) => id)], ["position", "parentId"]);
      break;
    case "groupNodes":
    case "ungroupNodes": permit(expandGroups(before.nodes, command.ids), ["groupId"]); break;
    case "removeElements":
      // Reparenting children and clearing undersized groups are part of the domain cascade.
      permit(before.nodes.map(({ id }) => id), ["parentId", "groupId"]);
      break;
    case "setLocked":
    case "setHidden":
    case "updateViewport": return outsideScope; // Assistant tools do not expose these edits.
  }
  const remaining = new Map(after.nodes.map((node) => [node.id, node]));
  for (const node of before.nodes) {
    const next = remaining.get(node.id);
    if (!next || next === node) continue;
    const fields = new Set(allowed.get(node.id) ?? []);
    for (const key of new Set([...Object.keys(node), ...Object.keys(next)])) {
      if (fields.has(key)) continue;
      const field = key as keyof typeof node;
      if (JSON.stringify(node[field]) !== JSON.stringify(next[field])) return outsideScope;
    }
  }
  return null;
}
