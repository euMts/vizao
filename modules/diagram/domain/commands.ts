import { isShapeId, shapes } from "./shapes";
import { diagramSchema, unknownShapeMessage, type Diagram, type DiagramEdge, type DiagramNode, type EdgeEndpoint, type EdgeSide, type Point, type Size } from "./schema";
import { clearSmallGroups, expandGroups } from "./groups";
import { getNodeOrder, reorderNodes, type NodeOrderOperation } from "./node-order";
import { reanchorEdge, resolveEdgeSegments, reverseEdge } from "../geometry/routes";
import { isBlankText, reflowText, textFontSize, textLayoutFor, type AxisFix, type TextMeasure } from "../geometry/text-layout";
import type { ResizeDirection } from "../geometry/resize";

export type DiagramCommand =
  | { type: "addNode"; node: DiagramNode }
  | { type: "addElements"; nodes: DiagramNode[]; edges: DiagramEdge[] }
  | { type: "moveNodes"; positions: readonly { id: string; position: Point }[] }
  | { type: "reorderNodes"; ids: readonly string[]; operation: NodeOrderOperation }
  | { type: "resizeNode"; id: string; size: Size; position?: Point }
  | { type: "fitText"; id: string; grip: ResizeDirection }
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

export function editDiagram(diagram: Diagram, command: DiagramCommand, measure?: TextMeasure): CommandResult {
  let next: Diagram;
  const missing = { ok: false, code: "missing-element", message: "The diagram element no longer exists." } as const;

  switch (command.type) {
    case "addNode":
      if (!isShapeId(command.node.type)) return { ok: false, code: "invalid-diagram", message: unknownShapeMessage };
      next = { ...diagram, nodes: [...diagram.nodes, reflowText(command.node, undefined, measure)],
        nodeOrder: [...getNodeOrder(diagram), command.node.id] };
      break;
    case "addElements":
      if (!command.nodes.length && !command.edges.length) return { ok: true, diagram };
      next = { ...diagram, nodes: [...diagram.nodes, ...command.nodes], edges: [...diagram.edges, ...command.edges],
        ...(command.nodes.length && { nodeOrder: [...getNodeOrder(diagram), ...command.nodes.map(({ id }) => id)] }) };
      break;
    case "reorderNodes": {
      const order = getNodeOrder(diagram);
      const ids = new Set(command.ids);
      const existing = new Set(order);
      if (command.ids.some((id) => !existing.has(id))) return missing;
      const nodeOrder = reorderNodes(order, ids, command.operation);
      // A permutation of the existing IDs preserves the validated diagram.
      return { ok: true, diagram: nodeOrder === order ? diagram : { ...diagram, nodeOrder: [...nodeOrder] } };
    }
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
      const { minSize } = shapes[node.type].capabilities;
      if ((command.size.width !== node.size.width && command.size.width < minSize.width) ||
          (command.size.height !== node.size.height && command.size.height < minSize.height)) {
        return { ok: false, code: "invalid-diagram", message: "The card is below its minimum size." };
      }
      const resized = resizeNode(node, command.size, command.position, measure);
      if (sameTextBox(node, resized)) return { ok: true, diagram };
      next = { ...diagram, nodes: replaceNode(diagram, resized) };
      break;
    }
    case "fitText": {
      const node = diagram.nodes.find(({ id }) => id === command.id);
      if (!node) return missing;
      if (!shapes[node.type].capabilities.contentSizing || (command.grip.x === 0 && command.grip.y === 0)) {
        return { ok: false, code: "invalid-diagram", message: "Only a text edge can fit to its content." };
      }
      const layout = { ...textLayoutFor(node) };
      if (command.grip.x) layout.width = "auto";
      if (command.grip.y) layout.height = "auto";
      const fixed = {
        ...(command.grip.x ? { x: -command.grip.x as AxisFix } : {}),
        ...(command.grip.y ? { y: -command.grip.y as AxisFix } : {}),
      };
      const fitted = reflowText({ ...node, textLayout: layout }, fixed, measure);
      if (sameTextBox(node, fitted)) return { ok: true, diagram };
      next = { ...diagram, nodes: replaceNode(diagram, fitted) };
      break;
    }
    case "styleNode":
    case "rotateNode":
    case "updateNode":
      if (!diagram.nodes.some(({ id }) => id === command.id)) return missing;
      next = { ...diagram, nodes: diagram.nodes.map((node) => {
        if (node.id !== command.id) return node;
        if (command.type === "rotateNode") return { ...node, rotation: command.rotation };
        const style = command.type === "styleNode" ? { ...node.style, ...command.style } : command.style;
        const label = command.type === "updateNode" ? command.label : node.data.label;
        return updateNodeContent(node, label, style, measure);
      }) };
      break;
    case "removeElements":
      next = removeElements(diagram, command.nodeIds, command.edgeIds);
      break;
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
    if (!resolveEdgeSegments(command.edge, nodes, { edges })?.length) {
      return { ok: false, code: "invalid-diagram", message: "There is no safe route between these endpoints." };
    }
  }
  if (command.type === "addNode" || command.type === "addElements" || command.type === "updateNode") {
    next = stripBlankText(next);
    if (next.nodes.length === diagram.nodes.length && next.edges.length === diagram.edges.length &&
        next.nodes.every((node, index) => node === diagram.nodes[index]) &&
        next.edges.every((edge, index) => edge === diagram.edges[index])) return { ok: true, diagram };
  }
  return { ok: true, diagram: next };
}

export function updateNodeContent(node: DiagramNode, label: string, style = node.style, measure?: TextMeasure): DiagramNode {
  if (label === node.data.label && style === node.style) return node;
  const updated = { ...node, data: { ...node.data, label }, style };
  return label !== node.data.label || textFontSize(node) !== textFontSize(updated)
    ? reflowText(updated, undefined, measure)
    : updated;
}

function sameTextBox(before: DiagramNode, after: DiagramNode) {
  return before.size.width === after.size.width && before.size.height === after.size.height &&
    before.position.x === after.position.x && before.position.y === after.position.y &&
    before.textLayout?.width === after.textLayout?.width && before.textLayout?.height === after.textLayout?.height;
}

function replaceNode(diagram: Diagram, node: DiagramNode) {
  return diagram.nodes.map((item) => item.id === node.id ? node : item);
}

export function resizeNode(node: DiagramNode, size: Size, position?: Point, measure?: TextMeasure): DiagramNode {
  const resized = { ...node, size, position: position ?? node.position };
  if (!shapes[node.type].capabilities.contentSizing) return resized;
  const layout = { ...textLayoutFor(node) };
  if (size.width !== node.size.width) layout.width = "manual";
  if (size.height !== node.size.height) layout.height = "manual";
  return reflowText({ ...resized, textLayout: layout }, undefined, measure);
}

export function stripBlankText(diagram: Diagram): Diagram {
  const blank = diagram.nodes.filter((node) =>
    shapes[node.type].capabilities.contentSizing && isBlankText(node.data.label)).map(({ id }) => id);
  return blank.length ? removeElements(diagram, blank, []) : diagram;
}

function removeElements(diagram: Diagram, nodeIds: readonly string[], edgeIds: readonly string[]): Diagram {
  const nodes = new Set(nodeIds);
  const edges = new Set(edgeIds);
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
  return { ...diagram, nodes: clearSmallGroups(diagram.nodes.filter(({ id }) => !nodes.has(id))),
    ...(diagram.nodeOrder && nodes.size && { nodeOrder: diagram.nodeOrder.filter((id) => !nodes.has(id)) }),
    edges: diagram.edges.filter(({ id }) => !edges.has(id)) };
}
