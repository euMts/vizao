import { alignNodePositions, distributeNodePositions, type AlignMode, type DistributeMode } from "../geometry/arrange";
import { isShapeId, shapes, type ShapeId } from "./shapes";
import { diagramSchema, unknownShapeMessage, type Diagram, type DiagramEdge, type DiagramNode, type EdgeEndpoint, type EdgeSide, type Point, type Size } from "./schema";
import { clearSmallGroups, expandGroups } from "./groups";
import { isContainer, nodesById, parentChain, descendantsOf, expandedMovePositions, hideTargets, isEffectivelyLocked, lockedDescendantMoveMessage, lockTargets, withParentsBehind, wouldCycle } from "./membership";
import { getNodeOrder, placeNodes, reorderNodes, type NodeOrderOperation } from "./node-order";
import { reanchorEdge, resolveEdgeSegments, reverseEdge } from "../geometry/routes";
import { isBlankText, reflowText, textFontSize, textLayoutFor, type AxisFix, type TextMeasure } from "../geometry/text-layout";
import { containerPlacement, fittedContainer, reserveContainerTitleCorridor } from "./container-layout";
import type { ResizeDirection } from "../geometry/resize";

export type DiagramCommand =
  | { type: "addNode"; node: DiagramNode }
  | { type: "wrapNodes"; node: DiagramNode; ids: readonly string[]; fit?: boolean; fixedIds?: readonly string[] }
  | { type: "addElements"; nodes: DiagramNode[]; edges: DiagramEdge[] }
  | { type: "moveNodes"; positions: readonly { id: string; position: Point }[]; parents?: readonly { id: string; parentId: string | null }[] }
  | { type: "reorderNodes"; ids: readonly string[]; operation: NodeOrderOperation | "front-of" | "back-of"; targetId?: string }
  | { type: "alignNodes"; ids: readonly string[]; alignment: AlignMode }
  | { type: "distributeNodes"; ids: readonly string[]; axis: DistributeMode }
  | { type: "setParent"; ids: readonly string[]; parentId: string | null }
  | { type: "setLocked"; ids: readonly string[]; locked: boolean }
  | { type: "setHidden"; ids: readonly string[]; hidden: boolean }
  | { type: "resizeNode"; id: string; size: Size; position?: Point; compactTitle?: true }
  | { type: "fitText"; id: string; grip: ResizeDirection }
  | { type: "rotateNode"; id: string; rotation: number }
  | { type: "updateNode"; id: string; label: string; style: DiagramNode["style"] }
  | { type: "styleNode"; id: string; style: Partial<DiagramNode["style"]> }
  | { type: "styleEdge"; id: string; style: Partial<DiagramEdge["style"]> }
  | { type: "reverseEdge"; id: string }
  | { type: "removeElements"; nodeIds: readonly string[]; edgeIds: readonly string[] }
  | { type: "connectPorts"; edge: DiagramEdge }
  | { type: "reconnectEdge"; id: string; side: EdgeSide; endpoint: EdgeEndpoint }
  | { type: "updateEdge"; id: string; route: DiagramEdge["route"]; style?: DiagramEdge["style"]; label?: string }
  | { type: "setNodeType"; id: string; shapeType: ShapeId; label?: string }
  | { type: "updateViewport"; viewport: Diagram["viewport"] }
  | { type: "groupNodes"; ids: readonly string[]; groupId: string }
  | { type: "ungroupNodes"; ids: readonly string[] }
  | { type: "rename"; name: string };

type CommandResult =
  | { ok: true; diagram: Diagram }
  | { ok: false; code: "missing-element" | "invalid-diagram"; message: string };

const lockedEdit = { ok: false, code: "invalid-diagram", message: "Locked elements cannot be changed." } as const;
const containerCycle = { ok: false, code: "invalid-diagram", message: "Containers cannot contain themselves." } as const;

export function editDiagram(diagram: Diagram, command: DiagramCommand, measure?: TextMeasure): CommandResult {
  let next: Diagram;
  const missing = { ok: false, code: "missing-element", message: "The diagram element no longer exists." } as const;

  switch (command.type) {
    case "addNode": {
      if (!isShapeId(command.node.type)) return { ok: false, code: "invalid-diagram", message: unknownShapeMessage };
      const node = reflowText(command.node, undefined, measure);
      const nodes = [...diagram.nodes, node];
      next = { ...diagram, nodes, nodeOrder: [...withParentsBehind([...getNodeOrder(diagram), node.id], nodes)] };
      break;
    }
    case "wrapNodes": {
      const byId = nodesById(diagram.nodes);
      const selected = new Set(command.ids);
      if ([...selected].some((id) => !byId.has(id))) return missing;
      if (!isShapeId(command.node.type) || !isContainer(command.node)) {
        return { ok: false, code: "invalid-diagram", message: "Choose a registered container shape." };
      }
      // A selected ancestor carries its subtree; listed descendants retain their parent.
      const roots = [...selected].filter((id) => !parentChain(byId, id).some((parent) => selected.has(parent)));
      const members = [...roots.map((id) => byId.get(id)!), ...descendantsOf(diagram.nodes, roots)];
      if (affectsLocked(diagram.nodes, members.map(({ id }) => id))) return lockedEdit;
      const parents = new Set(roots.map((id) => byId.get(id)?.parentId));
      if (parents.size > 1) {
        return { ok: false, code: "invalid-diagram", message: "Members must share a parent to preserve their existing hierarchy." };
      }
      const parentId = roots.length ? byId.get(roots[0])?.parentId : command.node.parentId;
      let node = { ...command.node, ...(parentId && { parentId }) };
      if (command.fit !== false) {
        const fitted = fittedContainer(node, members);
        if (fitted) node = { ...node, ...fitted };
      }
      let placed = diagram.nodes;
      if (members.length && command.fit !== false) {
        const offset = containerPlacement(node, members, diagram.nodes, command.fixedIds ?? []);
        if (!offset) return { ok: false, code: "invalid-diagram", message: "The container cannot fit without moving restricted cards or overlapping other elements." };
        if (offset.x || offset.y) {
          const translate = (position: Point) => ({ x: position.x + offset.x, y: position.y + offset.y });
          node = { ...node, position: translate(node.position) };
          const positions = new Map(members.map((member) => [member.id, translate(member.position)]));
          placed = applyPositions(diagram.nodes, positions);
        }
      }
      const parented = applyParentUpdates(placed, roots.map((id) => ({ id, parentId: node.id })));
      if (members.length && command.fit !== false) {
        node = reserveContainerTitleCorridor(node, members, parented, diagram.edges);
      }
      const nodes = [...parented, node];
      next = { ...diagram, nodes, nodeOrder: [...withParentsBehind([...getNodeOrder(diagram), node.id], nodes)] };
      break;
    }
    case "addElements":
      if (!command.nodes.length && !command.edges.length) return { ok: true, diagram };
      next = { ...diagram, nodes: [...diagram.nodes, ...command.nodes], edges: [...diagram.edges, ...command.edges],
        ...(command.nodes.length && { nodeOrder: [...withParentsBehind(
          [...getNodeOrder(diagram), ...command.nodes.map(({ id }) => id)],
          [...diagram.nodes, ...command.nodes],
        )] }) };
      break;
    case "reorderNodes": {
      const order = getNodeOrder(diagram);
      const ids = new Set(command.ids);
      const existing = new Set(order);
      if (command.ids.some((id) => !existing.has(id))) return missing;
      if ((command.operation === "front-of" || command.operation === "back-of") && !command.targetId) {
        return { ok: false, code: "invalid-diagram", message: "Choose a card to place the selection against." };
      }
      if (affectsLocked(diagram.nodes, command.ids)) return lockedEdit;
      const placed = command.operation === "front-of" || command.operation === "back-of"
        ? placeNodes(order, ids, command.targetId ?? "", command.operation === "front-of")
        : reorderNodes(order, ids, command.operation);
      const nodeOrder = withParentsBehind(placed, diagram.nodes);
      // A permutation of the existing IDs preserves the validated diagram.
      return { ok: true, diagram: sameOrder(nodeOrder, order) ? diagram : { ...diagram, nodeOrder: [...nodeOrder] } };
    }
    case "moveNodes": {
      const known = new Set(diagram.nodes.map(({ id }) => id));
      if (command.positions.some(({ id }) => !known.has(id)) || command.parents?.some(({ id }) => !known.has(id))) return missing;
      const positions = expandedMovePositions(diagram.nodes, new Map(command.positions.map(({ id, position }) => [id, position])));
      const parentIds = command.parents?.map(({ id }) => id) ?? [];
      if (affectsLocked(diagram.nodes, [...positions.keys(), ...parentIds])) {
        const explicit = [...command.positions.map(({ id }) => id), ...parentIds];
        return explicit.some((id) => isEffectivelyLocked(diagram.nodes, id))
          ? lockedEdit
          : { ok: false, code: "invalid-diagram", message: lockedDescendantMoveMessage } as const;
      }
      if (command.parents?.some((item) => wouldCycle(diagram.nodes, parentIds, item.parentId))) return containerCycle;
      next = commitNodes(diagram, applyParentUpdates(applyPositions(diagram.nodes, positions), command.parents ?? []));
      if (next === diagram) return { ok: true, diagram };
      break;
    }
    case "alignNodes":
    case "distributeNodes": {
      const positions = command.type === "alignNodes"
        ? alignNodePositions(diagram.nodes, command.ids, command.alignment)
        : distributeNodePositions(diagram.nodes, command.ids, command.axis).positions;
      if (!positions) return { ok: true, diagram };
      next = commitNodes(diagram, applyPositions(diagram.nodes, positions));
      if (next === diagram) return { ok: true, diagram };
      break;
    }
    case "setParent": {
      const known = new Set(diagram.nodes.map(({ id }) => id));
      if (command.ids.some((id) => !known.has(id))) return missing;
      if (affectsLocked(diagram.nodes, command.ids)) return lockedEdit;
      if (wouldCycle(diagram.nodes, command.ids, command.parentId)) return containerCycle;
      next = commitNodes(diagram, applyParentUpdates(diagram.nodes, command.ids.map((id) => ({ id, parentId: command.parentId }))));
      if (next === diagram) return { ok: true, diagram };
      break;
    }
    case "setLocked":
    case "setHidden": {
      const flag = command.type === "setLocked" ? "locked" : "hidden";
      const flags = command.type === "setLocked"
        ? lockTargets(diagram.nodes, command.ids, command.locked)
        : hideTargets(diagram.nodes, command.ids, command.hidden);
      next = commitNodes(diagram, applyPresence(diagram.nodes, flags, flag));
      if (next === diagram) return { ok: true, diagram };
      break;
    }
    case "resizeNode": {
      const node = diagram.nodes.find(({ id }) => id === command.id);
      if (!node) return missing;
      if (isEffectivelyLocked(diagram.nodes, command.id)) return lockedEdit;
      const { minSize } = shapes[node.type].capabilities;
      if ((command.size.width !== node.size.width && command.size.width < minSize.width) ||
          (command.size.height !== node.size.height && command.size.height < minSize.height)) {
        return { ok: false, code: "invalid-diagram", message: "The card is below its minimum size." };
      }
      const resized = resizeNode(command.compactTitle ? { ...node, compactTitle: true } : node, command.size, command.position, measure);
      if (sameTextBox(node, resized)) return { ok: true, diagram };
      next = { ...diagram, nodes: replaceNode(diagram, resized) };
      break;
    }
    case "fitText": {
      const node = diagram.nodes.find(({ id }) => id === command.id);
      if (!node) return missing;
      if (isEffectivelyLocked(diagram.nodes, command.id)) return lockedEdit;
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
      if (isEffectivelyLocked(diagram.nodes, command.id)) return lockedEdit;
      next = { ...diagram, nodes: diagram.nodes.map((node) => {
        if (node.id !== command.id) return node;
        if (command.type === "rotateNode") return { ...node, rotation: command.rotation };
        const style = command.type === "styleNode" ? { ...node.style, ...command.style } : command.style;
        const label = command.type === "updateNode" ? command.label : node.data.label;
        return updateNodeContent(node, label, style, measure);
      }) };
      break;
    case "removeElements":
      if (removalTouchesLocked(diagram, command.nodeIds, command.edgeIds)) return lockedEdit;
      next = removeElements(diagram, command.nodeIds, command.edgeIds);
      break;
    case "connectPorts":
      if (edgeTouchesLocked(diagram, command.edge)) return lockedEdit;
      next = { ...diagram, edges: [...diagram.edges, command.edge] };
      break;
    case "reconnectEdge": {
      const edge = diagram.edges.find(({ id }) => id === command.id);
      if (!edge) return missing;
      if (edgeTouchesLocked(diagram, edge) || edgeTouchesLocked(diagram, { ...edge, [command.side]: command.endpoint })) return lockedEdit;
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
    case "updateEdge": {
      const edge = diagram.edges.find(({ id }) => id === command.id);
      if (!edge) return missing;
      if (edgeTouchesLocked(diagram, edge)) return lockedEdit;
      const edges = diagram.edges.map((item) => {
        if (item.id !== command.id) return item;
        if (command.type === "reverseEdge") return reverseEdge(item);
        if (command.type === "styleEdge") return { ...item, style: { ...item.style, ...command.style } };
        const style = command.style ?? item.style;
        const data = command.label === undefined ? item.data : { ...item.data, label: command.label };
        const nextEdge = { ...item, route: command.route, style, ...(data ? { data } : {}) };
        return JSON.stringify(nextEdge) === JSON.stringify(item) ? item : nextEdge;
      });
      if (edges.every((item, index) => item === diagram.edges[index])) return { ok: true, diagram };
      next = { ...diagram, edges };
      break;
    }
    case "setNodeType": {
      const node = diagram.nodes.find(({ id }) => id === command.id);
      if (!node) return missing;
      if (!isShapeId(command.shapeType)) return { ok: false, code: "invalid-diagram", message: unknownShapeMessage };
      if (isEffectivelyLocked(diagram.nodes, command.id)) return lockedEdit;
      const replacement = withNodeType(node, command.shapeType, command.label);
      if (replacement === node) return { ok: true, diagram };
      next = { ...diagram, nodes: replaceNode(diagram, replacement) };
      break;
    }
    case "updateViewport":
      next = { ...diagram, viewport: command.viewport };
      break;
    case "groupNodes":
    case "ungroupNodes": {
      const selected = expandGroups(diagram.nodes, command.ids);
      if (affectsLocked(diagram.nodes, selected)) return lockedEdit;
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

function styleForShape(type: ShapeId, style: DiagramNode["style"]): DiagramNode["style"] {
  const shape = shapes[type];
  const next = { ...style };
  if (shape.renderer === "icon" && !shape.legacyGeometricNode) {
    // Fill and border are kept for detail cards, which draw a frame; stacked cards ignore them.
    const { textColor, fontSize, horizontalAlign, fill, fillOpacity, border, borderOpacity, borderWidth } = style;
    return Object.fromEntries(Object.entries({ textColor, fontSize, horizontalAlign, fill, fillOpacity, border, borderOpacity, borderWidth })
      .filter(([, value]) => value != null)) as DiagramNode["style"];
  }
  if (!shape.capabilities.fill) {
    delete next.fill;
    delete next.fillOpacity;
  }
  if (!shape.capabilities.border) {
    delete next.border;
    delete next.borderOpacity;
    delete next.borderWidth;
  }
  if (!shape.capabilities.verticalTextAlignment) delete next.verticalAlign;
  return next;
}

function withNodeType(node: DiagramNode, shapeType: ShapeId, label?: string): DiagramNode {
  const definition = shapes[shapeType];
  const previous = shapes[node.type];
  const nextLabel = label ?? (node.data.label === (previous.defaultLabel ?? "") ? (definition.defaultLabel ?? node.data.label) : node.data.label);
  const size = {
    width: Math.max(node.size.width, definition.capabilities.minSize.width),
    height: Math.max(node.size.height, definition.capabilities.minSize.height),
  };
  const style = styleForShape(shapeType, node.style);
  if (shapeType === node.type && nextLabel === node.data.label && size.width === node.size.width && size.height === node.size.height &&
      JSON.stringify(style) === JSON.stringify(node.style)) return node;
  const { rotation, textLayout, compactTitle, ...rest } = node;
  const replaced: DiagramNode = {
    ...rest,
    type: shapeType,
    size,
    data: { ...node.data, label: nextLabel },
    // Port ids and offsets belong to the card. Connectable shapes share the
    // same perimeter sides, so existing attachments can keep those references.
    ports: previous.capabilities.connect && definition.capabilities.connect
      ? node.ports
      : definition.ports.map((port) => ({ ...port })),
    style,
    ...(definition.capabilities.container && compactTitle ? { compactTitle } : {}),
    ...(definition.capabilities.rotate && rotation ? { rotation } : {}),
    ...(definition.capabilities.contentSizing ? { textLayout: textLayout ?? { width: "auto" as const, height: "auto" as const } } : {}),
  };
  const next = definition.capabilities.contentSizing ? reflowText(replaced) : replaced;
  return JSON.stringify(next) === JSON.stringify(node) ? node : next;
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
    before.compactTitle === after.compactTitle && before.textLayout?.width === after.textLayout?.width && before.textLayout?.height === after.textLayout?.height;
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

function affectsLocked(nodes: readonly DiagramNode[], ids: Iterable<string>) {
  return [...ids].some((id) => isEffectivelyLocked(nodes, id));
}

function edgeTouchesLocked(diagram: Diagram, edge: DiagramEdge) {
  return [edge.source, edge.target].some((endpoint) => endpoint.kind === "attached" && isEffectivelyLocked(diagram.nodes, endpoint.nodeId));
}

function removalTouchesLocked(diagram: Diagram, nodeIds: readonly string[], edgeIds: readonly string[]) {
  if (affectsLocked(diagram.nodes, nodeIds)) return true;
  const removing = new Set(nodeIds);
  for (const id of nodeIds) {
    if (descendantsOf(diagram.nodes, [id]).some((child) => !removing.has(child.id) && isEffectivelyLocked(diagram.nodes, child.id))) return true;
  }
  const edges = new Set(edgeIds);
  for (const edge of diagram.edges) {
    if ([edge.source, edge.target].some((endpoint) => endpoint.kind === "attached" && removing.has(endpoint.nodeId))) edges.add(edge.id);
  }
  return [...edges].some((id) => {
    const edge = diagram.edges.find((item) => item.id === id);
    return Boolean(edge && [edge.source, edge.target].some((endpoint) =>
      endpoint.kind === "attached" && !removing.has(endpoint.nodeId) && isEffectivelyLocked(diagram.nodes, endpoint.nodeId)));
  });
}

function applyPositions(nodes: readonly DiagramNode[], positions: ReadonlyMap<string, Point>) {
  return nodes.map((node) => {
    const position = positions.get(node.id);
    if (!position || (position.x === node.position.x && position.y === node.position.y)) return node;
    return { ...node, position };
  });
}

function applyParentUpdates(nodes: readonly DiagramNode[], parents: readonly { id: string; parentId: string | null }[]) {
  const updates = new Map(parents.map((item) => [item.id, item.parentId]));
  return nodes.map((node) => {
    if (!updates.has(node.id)) return node;
    const parentId = updates.get(node.id);
    if ((parentId || undefined) === node.parentId) return node;
    if (!parentId) {
      const { parentId: removed, ...rest } = node;
      void removed;
      return rest;
    }
    return { ...node, parentId };
  });
}

function applyPresence(nodes: readonly DiagramNode[], flags: ReadonlyMap<string, boolean>, flag: "locked" | "hidden") {
  return nodes.map((node) => {
    if (!flags.has(node.id) || Boolean(node[flag]) === flags.get(node.id)) return node;
    if (!flags.get(node.id)) {
      if (flag === "locked") {
        const { locked, ...rest } = node;
        void locked;
        return rest;
      }
      const { hidden, ...rest } = node;
      void hidden;
      return rest;
    }
    return { ...node, [flag]: true as const };
  });
}

function sameOrder(next: readonly string[], order: readonly string[]) {
  return next.length === order.length && next.every((id, index) => id === order[index]);
}

function commitNodes(diagram: Diagram, nodes: readonly DiagramNode[]) {
  const current = getNodeOrder(diagram);
  const behind = withParentsBehind(current, nodes);
  const nodesChanged = nodes.some((node, index) => node !== diagram.nodes[index]);
  const orderChanged = !sameOrder(behind, current);
  if (!nodesChanged && !orderChanged) return diagram;
  return { ...diagram, nodes: [...nodes], ...(orderChanged ? { nodeOrder: [...behind] } : {}) };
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
  const byId = new Map(diagram.nodes.map((node) => [node.id, node]));
  const survivingParent = (parentId: string | undefined) => {
    const seen = new Set<string>();
    let current = parentId;
    while (current && nodes.has(current) && !seen.has(current)) {
      seen.add(current);
      current = byId.get(current)?.parentId;
    }
    return current;
  };
  const remaining = diagram.nodes.filter(({ id }) => !nodes.has(id)).map((node) => {
    if (!node.parentId || !nodes.has(node.parentId)) return node;
    const parentId = survivingParent(node.parentId);
    if (!parentId) {
      const { parentId: removed, ...rest } = node;
      void removed;
      return rest;
    }
    return { ...node, parentId };
  });
  const order = getNodeOrder(diagram).filter((id) => !nodes.has(id));
  const behind = withParentsBehind(order, remaining);
  const orderChanged = behind.some((id, index) => id !== order[index]);
  return { ...diagram, nodes: clearSmallGroups(remaining),
    ...((diagram.nodeOrder || orderChanged) && { nodeOrder: [...behind] }),
    edges: diagram.edges.filter(({ id }) => !edges.has(id)) };
}
