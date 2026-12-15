import { diagramSchema, type Diagram, type DiagramEdge, type DiagramNode, type EdgeEndpoint, type EdgeSide, type Point, type Size } from "./schema";
import { clearSmallGroups, expandGroups } from "./groups";
import { shapeCapabilities } from "./capabilities";
import { reanchorEdge, resolveEdgeSegments, reverseEdge } from "../geometry/routes";

export type DiagramCommand =
  | { type: "addNode"; node: DiagramNode }
  | { type: "addElements"; nodes: DiagramNode[]; edges: DiagramEdge[] }
  | { type: "moveNodes"; positions: readonly { id: string; position: Point }[] }
  | { type: "resizeNode"; id: string; size: Size; position?: Point }
  | { type: "rotateNode"; id: string; rotation: number }
  | { type: "updateNode"; id: string; label: string; style: DiagramNode["style"] }
  | { type: "styleNode"; id: string; style: Partial<DiagramNode["style"]> }
  | { type: "styleEdge"; id: string; style: Partial<DiagramEdge["style"]> }
  | { type: "reverseEdge"; id: string }
  | { type: "removeElements"; nodeIds: readonly string[]; edgeIds: readonly string[] }
  | { type: "connectPorts"; edge: DiagramEdge }
  | { type: "reconnectEdge"; id: string; side: EdgeSide; endpoint: EdgeEndpoint }
  | { type: "updateEdge"; id: string; route: DiagramEdge["route"]; style?: DiagramEdge["style"] }
  | { type: "updateViewport"; viewport: Diagram["viewport"] }
  | { type: "groupNodes"; ids: readonly string[]; groupId: string }
  | { type: "ungroupNodes"; ids: readonly string[] }
  | { type: "rename"; name: string };

type CommandResult =
  | { ok: true; diagram: Diagram }
  | { ok: false; code: "missing-element" | "invalid-diagram"; message: string };

export function editDiagram(diagram: Diagram, command: DiagramCommand): CommandResult {
  let next: Diagram;
  const missing = { ok: false, code: "missing-element", message: "The diagram element no longer exists." } as const;

  switch (command.type) {
    case "addNode":
      next = { ...diagram, nodes: [...diagram.nodes, command.node] };
      break;
    case "addElements":
      if (!command.nodes.length && !command.edges.length) return { ok: true, diagram };
      next = { ...diagram, nodes: [...diagram.nodes, ...command.nodes], edges: [...diagram.edges, ...command.edges] };
      break;
    case "moveNodes": {
      const positions = new Map(command.positions.map(({ id, position }) => [id, position]));
      if (command.positions.some(({ id }) => !diagram.nodes.some((node) => node.id === id))) return missing;
      next = { ...diagram, nodes: diagram.nodes.map((node) => {
        const position = positions.get(node.id);
        return position ? { ...node, position } : node;
      }) };
      break;
    }
    case "resizeNode": {
      const node = diagram.nodes.find(({ id }) => id === command.id);
      if (!node) return missing;
      const { minSize } = shapeCapabilities[node.type];
      if ((command.size.width !== node.size.width && command.size.width < minSize.width) ||
          (command.size.height !== node.size.height && command.size.height < minSize.height)) {
        return { ok: false, code: "invalid-diagram", message: "The card is below its minimum size." };
      }
      next = { ...diagram, nodes: diagram.nodes.map((item) => item.id === command.id
        ? { ...item, size: command.size, position: command.position ?? item.position }
        : item) };
      break;
    }
    case "styleNode":
    case "rotateNode":
    case "updateNode":
      if (!diagram.nodes.some(({ id }) => id === command.id)) return missing;
      next = { ...diagram, nodes: diagram.nodes.map((node) => {
        if (node.id !== command.id) return node;
        if (command.type === "styleNode") return { ...node, style: { ...node.style, ...command.style } };
        if (command.type === "rotateNode") return { ...node, rotation: command.rotation };
        return { ...node, data: { ...node.data, label: command.label }, style: command.style };
      }) };
      break;
    case "removeElements": {
      const nodes = new Set(command.nodeIds);
      const edges = new Set(command.edgeIds);
      for (const { id, source, target } of diagram.edges) {
        if ((source.kind === "attached" && nodes.has(source.nodeId)) ||
            (target.kind === "attached" && nodes.has(target.nodeId))) edges.add(id);
      }
      const children = new Map<string, string[]>();
      for (const edge of diagram.edges) {
        if (!edge.branch) continue;
        const siblings = children.get(edge.branch.edgeId) ?? [];
        siblings.push(edge.id);
        children.set(edge.branch.edgeId, siblings);
      }
      for (const id of edges) {
        for (const child of children.get(id) ?? []) edges.add(child);
      }
      next = { ...diagram, nodes: clearSmallGroups(diagram.nodes.filter(({ id }) => !nodes.has(id))),
        edges: diagram.edges.filter(({ id }) => !edges.has(id)) };
      break;
    }
    case "connectPorts":
      next = { ...diagram, edges: [...diagram.edges, command.edge] };
      break;
    case "reconnectEdge": {
      const edge = diagram.edges.find(({ id }) => id === command.id);
      if (!edge) return missing;
      const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
      const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
      const resolved = reanchorEdge(edge, command.side, command.endpoint, nodes, edges);
      if (!resolved) return { ok: false, code: "invalid-diagram", message: "There is no safe route between these endpoints." };
      if (resolved.edge === edge) return { ok: true, diagram };
      next = { ...diagram, edges: diagram.edges.map((item) => item === edge ? resolved.edge : item) };
      break;
    }
    case "reverseEdge":
    case "styleEdge":
    case "updateEdge":
      if (!diagram.edges.some(({ id }) => id === command.id)) return missing;
      next = { ...diagram, edges: diagram.edges.map((edge) => {
        if (edge.id !== command.id) return edge;
        if (command.type === "reverseEdge") return reverseEdge(edge);
        if (command.type === "styleEdge") return { ...edge, style: { ...edge.style, ...command.style } };
        return { ...edge, route: command.route, style: command.style ?? edge.style };
      }) };
      break;
    case "updateViewport":
      next = { ...diagram, viewport: command.viewport };
      break;
    case "groupNodes":
    case "ungroupNodes": {
      const selected = expandGroups(diagram.nodes, command.ids);
      const nodes = diagram.nodes.filter(({ id }) => selected.has(id));
      const groupId = command.type === "groupNodes" ? command.groupId : undefined;
      if (nodes.length < 2 || nodes.every((node) => node.groupId === groupId)) return { ok: true, diagram };
      if (groupId && diagram.nodes.some((node) => node.groupId === groupId && !selected.has(node.id))) {
        return { ok: false, code: "invalid-diagram", message: "This group already exists." };
      }
      next = { ...diagram, nodes: diagram.nodes.map((node) => selected.has(node.id) ? { ...node, groupId } : node) };
      break;
    }
    case "rename":
      next = { ...diagram, name: command.name };
      break;
  }

  const result = diagramSchema.safeParse(next);
  if (!result.success) {
    return { ok: false, code: "invalid-diagram", message: result.error.issues[0].message };
  }
  if (command.type === "connectPorts") {
    const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
    const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
    if (resolveEdgeSegments(command.edge, nodes, { edges }) === undefined) {
      return { ok: false, code: "invalid-diagram", message: "There is no safe route between these endpoints." };
    }
  }
  return { ok: true, diagram: next };
}
