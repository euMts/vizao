import { z } from "zod";
import { inputLimits } from "@/lib/input-limits";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { cloneFragment, getFragment } from "@/modules/diagram/domain/fragments";
import { descendantsOf, isContainer, isEffectivelyHidden, isEffectivelyLocked, wouldCycle } from "@/modules/diagram/domain/membership";
import { createShape, type Diagram, type DiagramEdge, type DiagramNode } from "@/modules/diagram/domain/schema";
import { isShapeId, searchShapes, shapes, type ShapeId } from "@/modules/diagram/domain/shapes";
import { analyzeDiagram, type Diagnostic } from "@/modules/diagram/geometry/analysis";
import { alignModes, distributeModes } from "@/modules/diagram/geometry/arrange";
import { findFreeOrigin, fittedContainer, layoutPositions, layoutStrategies } from "./layout";

export type ToolScope = {
  diagram: Diagram;
  selection: readonly string[];
  operations: DiagramCommand[];
  refs: Map<string, string>;
  baseline: ReadonlySet<string>;
  createId: (prefix: string) => string;
  maxOperations: number;
};

export type ToolOutcome =
  | { ok: true; summary: string; data: unknown }
  | { ok: false; summary: string; fatal?: boolean };

const batch = inputLimits.aiBatch.max;
const refSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,40}$/);
const pointSchema = z.strictObject({
  x: z.number().min(inputLimits.coordinate.min).max(inputLimits.coordinate.max),
  y: z.number().min(inputLimits.coordinate.min).max(inputLimits.coordinate.max),
});
const idList = z.array(z.string().min(1).max(inputLimits.id.maxLength)).min(1).max(batch);

function schemaParameters(schema: z.ZodType) {
  const json = schema.toJSONSchema({ target: "draft-07" }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

function tool(name: string, description: string, parameters: z.ZodType) {
  return { name, description, parameters: schemaParameters(parameters), schema: parameters };
}

const createNodes = z.strictObject({
  nodes: z.array(z.strictObject({
    ref: refSchema.optional(),
    type: z.string().min(1).max(inputLimits.id.maxLength),
    label: z.string().max(inputLimits.cardTitle.maxLength).optional(),
    position: pointSchema.optional(),
    parent: z.string().min(1).max(inputLimits.id.maxLength).optional(),
  })).min(1).max(batch),
});
const updateNodes = z.strictObject({
  updates: z.array(z.strictObject({
    id: z.string().min(1).max(inputLimits.id.maxLength),
    label: z.string().max(inputLimits.cardTitle.maxLength).optional(),
    textColor: z.string().regex(inputLimits.color.pattern).optional(),
    fontSize: z.number().min(inputLimits.fontSize.min).max(inputLimits.fontSize.max).optional(),
  })).min(1).max(batch),
});
const moveNodes = z.strictObject({
  moves: z.array(z.strictObject({
    id: z.string().min(1).max(inputLimits.id.maxLength),
    position: pointSchema,
  })).min(1).max(batch),
});
const resizeNodes = z.strictObject({
  updates: z.array(z.strictObject({
    id: z.string().min(1).max(inputLimits.id.maxLength),
    width: z.number().gt(inputLimits.dimension.minExclusive).max(inputLimits.dimension.max),
    height: z.number().gt(inputLimits.dimension.minExclusive).max(inputLimits.dimension.max),
  })).min(1).max(batch),
});
const rotateNodes = z.strictObject({
  updates: z.array(z.strictObject({
    id: z.string().min(1).max(inputLimits.id.maxLength),
    rotation: z.number().min(inputLimits.rotation.min).max(inputLimits.rotation.max),
  })).min(1).max(batch),
});
const ids = z.strictObject({ ids: idList });
const duplicateNodes = z.strictObject({
  ids: idList,
  offset: pointSchema.optional(),
});
const createEdges = z.strictObject({
  edges: z.array(z.strictObject({
    source: z.string().min(1).max(inputLimits.id.maxLength),
    target: z.string().min(1).max(inputLimits.id.maxLength),
    label: z.string().max(inputLimits.connectionLabel.maxLength).optional(),
  })).min(1).max(batch),
});
const updateEdges = z.strictObject({
  updates: z.array(z.strictObject({
    id: z.string().min(1).max(inputLimits.id.maxLength),
    label: z.string().max(inputLimits.connectionLabel.maxLength).optional(),
    kind: z.enum(["straight", "orthogonal", "curved"]).optional(),
  })).min(1).max(batch),
});
const createContainer = z.strictObject({
  type: z.string().min(1).max(inputLimits.id.maxLength),
  label: z.string().max(inputLimits.cardTitle.maxLength).optional(),
  ref: refSchema.optional(),
  children: z.array(z.string().min(1).max(inputLimits.id.maxLength)).max(batch).optional(),
  fit: z.boolean().optional(),
});
const reparent = z.strictObject({
  ids: idList,
  parentId: z.string().min(1).max(inputLimits.id.maxLength).nullable(),
});
const align = z.strictObject({ ids: idList, alignment: z.enum(alignModes) });
const distribute = z.strictObject({ ids: idList, axis: z.enum(distributeModes) });
const reorder = z.strictObject({ ids: idList, operation: z.enum(["front", "forward", "backward", "back"]) });
const layout = z.strictObject({
  ids: idList,
  strategy: z.enum(layoutStrategies),
  gap: z.number().min(8).max(400).optional(),
});
const replaceType = z.strictObject({
  id: z.string().min(1).max(inputLimits.id.maxLength),
  type: z.string().min(1).max(inputLimits.id.maxLength),
  label: z.string().max(inputLimits.cardTitle.maxLength).optional(),
});
const page = z.strictObject({
  cursor: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(inputLimits.aiNodePage.max).optional(),
});
const searchNodes = page.extend({ query: z.string().max(inputLimits.shapeSearch.maxLength) });
const searchShapesSchema = z.strictObject({ query: z.string().max(inputLimits.shapeSearch.maxLength) });
const empty = z.strictObject({});

export const aiToolDefinitions = [
  tool("get_diagram_summary", "Summarize the working diagram, including counts, selection, and whether the context was truncated.", empty),
  tool("get_nodes", "List cards with positions, labels, parents, locks, and visibility. Results are paged.", page),
  tool("get_edges", "List connections. Results are paged.", page),
  tool("get_selection", "List the cards and connections selected in the editor when the request started.", empty),
  tool("search_nodes", "Find cards by id, type, or label.", searchNodes),
  tool("get_hierarchy", "List container parent and child relationships.", empty),
  tool("search_shape_types", "Search the registered shape catalog. Use a returned id when creating cards.", searchShapesSchema),
  tool("get_geometry_diagnostics", "Report overlaps, crossings, and clearances. Distinguish issues that already existed from issues introduced by this request.", empty),
  tool("get_available_space", "Find a free canvas position for a new card.", z.strictObject({
    width: z.number().gt(0).max(inputLimits.dimension.max).optional(),
    height: z.number().gt(0).max(inputLimits.dimension.max).optional(),
  })),
  tool("create_nodes", "Create cards. Omit position to place a card in free space. Use ref to name a card for later tools in this request.", createNodes),
  tool("update_nodes", "Change labels or label formatting for existing cards.", updateNodes),
  tool("move_nodes", "Move existing cards to explicit positions. Do not include cards the user did not ask to move.", moveNodes),
  tool("resize_nodes", "Resize existing cards.", resizeNodes),
  tool("rotate_nodes", "Rotate cards that support rotation.", rotateNodes),
  tool("delete_nodes", "Delete the listed cards. A container deletion leaves its children in place.", ids),
  tool("duplicate_nodes", "Duplicate the listed cards and the connections between them.", duplicateNodes),
  tool("create_edges", "Connect two cards from the right side of the source to the left side of the target.", createEdges),
  tool("update_edges", "Change a connection label or its automatic route kind.", updateEdges),
  tool("delete_edges", "Delete the listed connections.", ids),
  tool("reverse_edges", "Reverse the listed connections.", ids),
  tool("group_nodes", "Group at least two cards so they select and move together.", ids),
  tool("ungroup_nodes", "Remove the listed cards from their groups.", ids),
  tool("create_container", "Create a container shape and optionally parent existing cards inside it.", createContainer),
  tool("reparent_nodes", "Set or clear container membership without moving cards.", reparent),
  tool("align_nodes", "Align the listed cards. Locked cards are skipped by the diagram command.", align),
  tool("distribute_nodes", "Distribute the listed cards with equal gaps.", distribute),
  tool("reorder_nodes", "Change the stacking order of the listed cards.", reorder),
  tool("fit_nodes_to_content", "Fit text to its content, or grow a container around its children.", ids),
  tool("layout_nodes", "Arrange only the listed cards. horizontal, vertical, grid, hierarchical, or incremental.", layout),
  tool("replace_node_type", "Replace a card with another registered shape and keep its id and compatible connections.", replaceType),
] as const;

const definitions = new Map(aiToolDefinitions.map((item) => [item.name, item]));

export function toolCatalog() {
  return aiToolDefinitions.map(({ name, description, parameters }) => ({ name, description, parameters }));
}

function commit(scope: ToolScope, command: DiagramCommand): { ok: true } | { ok: false; message: string; fatal?: boolean } {
  if (scope.operations.length >= scope.maxOperations) {
    return { ok: false, message: "This request reached the operation limit.", fatal: true };
  }
  const result = editDiagram(scope.diagram, command);
  if (!result.ok) return { ok: false, message: result.message };
  if (result.diagram !== scope.diagram) {
    scope.diagram = result.diagram;
    scope.operations.push(command);
  }
  return { ok: true };
}

function nodeByRef(scope: ToolScope, value: string) {
  const id = scope.refs.get(value) ?? value;
  return scope.diagram.nodes.find((node) => node.id === id);
}

function edgeByRef(scope: ToolScope, value: string) {
  const id = scope.refs.get(value) ?? value;
  return scope.diagram.edges.find((edge) => edge.id === id);
}

function hiddenMessage(scope: ToolScope, values: readonly string[]) {
  const hidden = values.flatMap((value) => {
    const node = nodeByRef(scope, value);
    return node && isEffectivelyHidden(scope.diagram.nodes, node.id) ? [node.id] : [];
  });
  return hidden.length ? "Hidden elements stay unchanged." : null;
}

function pageOf<T>(items: readonly T[], cursor = 0, limit: number = inputLimits.aiNodePage.default) {
  const slice = items.slice(cursor, cursor + limit);
  const next = cursor + slice.length;
  return { items: slice, nextCursor: next < items.length ? next : null, total: items.length };
}

function compact(scope: ToolScope, node: DiagramNode) {
  return {
    id: node.id,
    type: node.type,
    name: shapes[node.type].name,
    label: node.data.label,
    position: node.position,
    size: node.size,
    rotation: node.rotation ?? 0,
    parentId: node.parentId ?? null,
    groupId: node.groupId ?? null,
    locked: isEffectivelyLocked(scope.diagram.nodes, node.id),
    hidden: isEffectivelyHidden(scope.diagram.nodes, node.id),
  };
}

function compactEdge(edge: DiagramEdge) {
  return { id: edge.id, source: edge.source, target: edge.target, label: edge.data?.label ?? "", route: edge.route, branch: edge.branch ?? null };
}

function diagnosticKey(item: Diagnostic) {
  if ("nodeIds" in item) return `${item.kind}:${[...item.nodeIds].sort().join(":")}`;
  if ("edgeIds" in item) return `${item.kind}:${[...item.edgeIds].sort().join(":")}`;
  return `${item.kind}:${item.edgeId}:${item.nodeId}`;
}

function diagnostics(scope: ToolScope) {
  const current = analyzeDiagram(scope.diagram).map((item) => ({ ...item, key: diagnosticKey(item) }));
  return {
    introduced: current.filter((item) => !scope.baseline.has(item.key)).slice(0, 50),
    preExisting: current.filter((item) => scope.baseline.has(item.key)).length,
    total: current.length,
  };
}

function remember(scope: ToolScope, ref: string | undefined, id: string) {
  if (ref) scope.refs.set(ref, id);
}

export function executeTool(scope: ToolScope, name: string, args: unknown): ToolOutcome {
  const definition = definitions.get(name as typeof aiToolDefinitions[number]["name"]);
  if (!definition) return { ok: false, summary: `Unknown tool ${name}.` };
  const parsed = definition.schema.safeParse(args);
  if (!parsed.success) return { ok: false, summary: "The tool arguments are not valid." };
  const saved = scope.diagram;
  const count = scope.operations.length;
  const refs = new Map(scope.refs);
  const result = runTool(scope, definition.name, parsed.data);
  if (!result.ok) {
    scope.diagram = saved;
    scope.operations.length = count;
    scope.refs.clear();
    for (const [key, value] of refs) scope.refs.set(key, value);
  }
  return result;
}

function runTool(scope: ToolScope, name: string, args: unknown): ToolOutcome {
  switch (name) {
    case "get_diagram_summary":
      return { ok: true, summary: `The diagram has ${scope.diagram.nodes.length} cards.`, data: {
        id: scope.diagram.id,
        name: scope.diagram.name,
        revision: scope.diagram.revision,
        nodes: scope.diagram.nodes.length,
        edges: scope.diagram.edges.length,
        selection: scope.selection,
        truncated: scope.diagram.nodes.length > inputLimits.aiContextNodes.max,
      } };
    case "get_nodes":
    case "get_edges":
    case "search_nodes": {
      const query = name === "search_nodes" ? (args as z.infer<typeof searchNodes>) : null;
      const { cursor, limit } = args as { cursor?: number; limit?: number };
      if (name === "get_edges") {
        const pageResult = pageOf(scope.diagram.edges.map(compactEdge), cursor, limit);
        return { ok: true, summary: `Listed ${pageResult.items.length} connections.`, data: pageResult };
      }
      const nodes = scope.diagram.nodes.filter((node) => {
        if (!query) return true;
        const text = query.query.toLowerCase();
        return node.id.toLowerCase().includes(text) || node.type.toLowerCase().includes(text) || node.data.label.toLowerCase().includes(text);
      });
      const pageResult = pageOf(nodes.map((node) => compact(scope, node)), cursor, limit);
      return { ok: true, summary: `Listed ${pageResult.items.length} cards.`, data: pageResult };
    }
    case "get_selection": {
      const nodes = scope.diagram.nodes.filter((node) => scope.selection.includes(node.id)).map((node) => compact(scope, node));
      const edges = scope.diagram.edges.filter((edge) => scope.selection.includes(edge.id)).map(compactEdge);
      return { ok: true, summary: `Selection has ${nodes.length} cards.`, data: { nodes, edges } };
    }
    case "get_hierarchy": {
      const tree = scope.diagram.nodes.map((node) => ({
        id: node.id,
        parentId: node.parentId ?? null,
        container: isContainer(node),
        children: scope.diagram.nodes.filter((child) => child.parentId === node.id).map((child) => child.id),
      }));
      return { ok: true, summary: "Read the container hierarchy.", data: tree };
    }
    case "search_shape_types": {
      const { query } = args as z.infer<typeof searchShapesSchema>;
      const matches = searchShapes(query).slice(0, 20).map((id) => {
        const shape = shapes[id];
        return {
          id,
          name: shape.name,
          description: shape.description ?? "",
          size: shape.size,
          minSize: shape.capabilities.minSize,
          container: shape.capabilities.container,
          connect: shape.capabilities.connect,
        };
      });
      return { ok: true, summary: matches.length ? `Found ${matches.length} shapes.` : "No registered shape matches that search.", data: matches };
    }
    case "get_geometry_diagnostics": {
      const report = diagnostics(scope);
      return { ok: true, summary: report.introduced.length ? "New geometry issues were found." : "No new geometry issues were found.", data: report };
    }
    case "get_available_space": {
      const size = args as { width?: number; height?: number };
      const origin = findFreeOrigin(scope.diagram.nodes, { width: size.width ?? 160, height: size.height ?? 80 });
      return { ok: true, summary: "Found free space.", data: origin };
    }
    case "create_nodes":
      return createCards(scope, args as z.infer<typeof createNodes>);
    case "update_nodes":
      return updateCards(scope, args as z.infer<typeof updateNodes>);
    case "move_nodes":
      return moveCards(scope, args as z.infer<typeof moveNodes>);
    case "resize_nodes":
      return resizeCards(scope, args as z.infer<typeof resizeNodes>);
    case "rotate_nodes":
      return rotateCards(scope, args as z.infer<typeof rotateNodes>);
    case "delete_nodes":
      return deleteCards(scope, (args as z.infer<typeof ids>).ids);
    case "duplicate_nodes":
      return duplicateCards(scope, args as z.infer<typeof duplicateNodes>);
    case "create_edges":
      return connectCards(scope, args as z.infer<typeof createEdges>);
    case "update_edges":
      return editConnections(scope, args as z.infer<typeof updateEdges>);
    case "delete_edges":
      return deleteConnections(scope, (args as z.infer<typeof ids>).ids);
    case "reverse_edges":
      return reverseConnections(scope, (args as z.infer<typeof ids>).ids);
    case "group_nodes":
      return groupCards(scope, (args as z.infer<typeof ids>).ids);
    case "ungroup_nodes":
      return ungroupCards(scope, (args as z.infer<typeof ids>).ids);
    case "create_container":
      return addContainer(scope, args as z.infer<typeof createContainer>);
    case "reparent_nodes":
      return reparentCards(scope, args as z.infer<typeof reparent>);
    case "align_nodes":
      return alignCards(scope, args as z.infer<typeof align>);
    case "distribute_nodes":
      return distributeCards(scope, args as z.infer<typeof distribute>);
    case "reorder_nodes":
      return reorderCards(scope, args as z.infer<typeof reorder>);
    case "fit_nodes_to_content":
      return fitCards(scope, (args as z.infer<typeof ids>).ids);
    case "layout_nodes":
      return layoutCards(scope, args as z.infer<typeof layout>);
    case "replace_node_type":
      return replaceCard(scope, args as z.infer<typeof replaceType>);
    default:
      return { ok: false, summary: `Unknown tool ${name}.` };
  }
}

function mutable(scope: ToolScope, values: readonly string[]) {
  const message = hiddenMessage(scope, values);
  if (message) return message;
  const missing = values.filter((value) => !nodeByRef(scope, value));
  return missing.length ? "The diagram element no longer exists." : null;
}

function createCards(scope: ToolScope, args: z.infer<typeof createNodes>): ToolOutcome {
  const created: string[] = [];
  for (const item of args.nodes) {
    if (!isShapeId(item.type)) return { ok: false, summary: `${item.type} is not a registered shape.` };
    const id = scope.createId("n");
    const position = item.position ?? findFreeOrigin(scope.diagram.nodes, shapes[item.type].size);
    let node = createShape(item.type, id, position);
    if (item.label != null) node = { ...node, data: { ...node.data, label: item.label } };
    const added = commit(scope, { type: "addNode", node });
    if (!added.ok) return { ok: false, summary: added.message, fatal: added.fatal };
    remember(scope, item.ref, id);
    created.push(id);
    if (item.parent) {
      const parent = nodeByRef(scope, item.parent);
      if (!parent || !shapes[parent.type].capabilities.container) return { ok: false, summary: "A card can only belong to a container." };
      const parented = commit(scope, { type: "setParent", ids: [id], parentId: parent.id });
      if (!parented.ok) return { ok: false, summary: parented.message, fatal: parented.fatal };
    }
  }
  return { ok: true, summary: `Created ${created.length} cards.`, data: { ids: created } };
}

function updateCards(scope: ToolScope, args: z.infer<typeof updateNodes>): ToolOutcome {
  const blocked = mutable(scope, args.updates.map((item) => item.id));
  if (blocked) return { ok: false, summary: blocked };
  for (const item of args.updates) {
    const node = nodeByRef(scope, item.id);
    if (!node) return { ok: false, summary: "The diagram element no longer exists." };
    const style = {
      ...node.style,
      ...(item.textColor ? { textColor: item.textColor } : {}),
      ...(item.fontSize ? { fontSize: item.fontSize } : {}),
    };
    const result = item.label != null
      ? commit(scope, { type: "updateNode", id: node.id, label: item.label, style })
      : commit(scope, { type: "styleNode", id: node.id, style });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  }
  return { ok: true, summary: `Updated ${args.updates.length} cards.`, data: { updated: args.updates.length } };
}

function moveCards(scope: ToolScope, args: z.infer<typeof moveNodes>): ToolOutcome {
  const blocked = mutable(scope, args.moves.map((item) => item.id));
  if (blocked) return { ok: false, summary: blocked };
  const positions = args.moves.flatMap((item) => {
    const node = nodeByRef(scope, item.id);
    return node ? [{ id: node.id, position: item.position }] : [];
  });
  const result = commit(scope, { type: "moveNodes", positions });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: `Moved ${positions.length} cards.`, data: { moved: positions.length } };
}

function resizeCards(scope: ToolScope, args: z.infer<typeof resizeNodes>): ToolOutcome {
  const blocked = mutable(scope, args.updates.map((item) => item.id));
  if (blocked) return { ok: false, summary: blocked };
  for (const item of args.updates) {
    const node = nodeByRef(scope, item.id);
    if (!node) return { ok: false, summary: "The diagram element no longer exists." };
    const result = commit(scope, { type: "resizeNode", id: node.id, size: { width: item.width, height: item.height } });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  }
  return { ok: true, summary: `Resized ${args.updates.length} cards.`, data: { resized: args.updates.length } };
}

function rotateCards(scope: ToolScope, args: z.infer<typeof rotateNodes>): ToolOutcome {
  const blocked = mutable(scope, args.updates.map((item) => item.id));
  if (blocked) return { ok: false, summary: blocked };
  for (const item of args.updates) {
    const node = nodeByRef(scope, item.id);
    if (!node) return { ok: false, summary: "The diagram element no longer exists." };
    if (!shapes[node.type].capabilities.rotate) return { ok: false, summary: `${shapes[node.type].name} cannot rotate.` };
    const result = commit(scope, { type: "rotateNode", id: node.id, rotation: item.rotation });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  }
  return { ok: true, summary: `Rotated ${args.updates.length} cards.`, data: { rotated: args.updates.length } };
}

function deleteCards(scope: ToolScope, values: readonly string[]): ToolOutcome {
  const blocked = mutable(scope, values);
  if (blocked) return { ok: false, summary: blocked };
  const nodeIds = values.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const before = scope.diagram.edges.length;
  const result = commit(scope, { type: "removeElements", nodeIds, edgeIds: [] });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: `Removed ${nodeIds.length} cards.`, data: { removed: nodeIds.length, detachedEdges: before - scope.diagram.edges.length } };
}

function duplicateCards(scope: ToolScope, args: z.infer<typeof duplicateNodes>): ToolOutcome {
  const blocked = mutable(scope, args.ids);
  if (blocked) return { ok: false, summary: blocked };
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const fragment = cloneFragment(getFragment(scope.diagram, new Set(ids), { descendants: true }), scope.diagram, () => scope.createId("n"));
  const offset = args.offset ?? { x: 48, y: 48 };
  const nodes = fragment.nodes.map((node) => ({ ...node, position: { x: node.position.x + offset.x, y: node.position.y + offset.y } }));
  const result = commit(scope, { type: "addElements", nodes, edges: fragment.edges });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: `Duplicated ${nodes.length} cards.`, data: { ids: nodes.map((node) => node.id) } };
}

function connection(scope: ToolScope, source: string, target: string, label?: string): DiagramEdge | string {
  const from = nodeByRef(scope, source);
  const to = nodeByRef(scope, target);
  if (!from || !to) return "The diagram element no longer exists.";
  if (!shapes[from.type].capabilities.connect || !shapes[to.type].capabilities.connect) return "One of these cards cannot be connected.";
  const edge: DiagramEdge = {
    id: scope.createId("e"),
    source: { kind: "attached", nodeId: from.id, portId: "right" },
    target: { kind: "attached", nodeId: to.id, portId: "left" },
    route: { mode: "auto", kind: "orthogonal" },
    avoidObstacles: true,
    style: {},
    ...(label ? { data: { label } } : {}),
  };
  return edge;
}

function connectCards(scope: ToolScope, args: z.infer<typeof createEdges>): ToolOutcome {
  const values = args.edges.flatMap((edge) => [edge.source, edge.target]);
  const blocked = hiddenMessage(scope, values);
  if (blocked) return { ok: false, summary: blocked };
  const ids: string[] = [];
  for (const item of args.edges) {
    const edge = connection(scope, item.source, item.target, item.label);
    if (typeof edge === "string") return { ok: false, summary: edge };
    const result = commit(scope, { type: "connectPorts", edge });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
    ids.push(edge.id);
  }
  return { ok: true, summary: `Added ${ids.length} connections.`, data: { ids } };
}

function editConnections(scope: ToolScope, args: z.infer<typeof updateEdges>): ToolOutcome {
  for (const item of args.updates) {
    const edge = edgeByRef(scope, item.id);
    if (!edge) return { ok: false, summary: "The diagram element no longer exists." };
    const route = item.kind ? { mode: "auto" as const, kind: item.kind } : edge.route;
    const result = commit(scope, { type: "updateEdge", id: edge.id, route, label: item.label });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  }
  return { ok: true, summary: `Updated ${args.updates.length} connections.`, data: { updated: args.updates.length } };
}

function deleteConnections(scope: ToolScope, values: readonly string[]): ToolOutcome {
  const edgeIds = values.flatMap((value) => edgeByRef(scope, value)?.id ?? []);
  if (edgeIds.length !== values.length) return { ok: false, summary: "The diagram element no longer exists." };
  const result = commit(scope, { type: "removeElements", nodeIds: [], edgeIds });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: `Removed ${edgeIds.length} connections.`, data: { removed: edgeIds.length } };
}

function reverseConnections(scope: ToolScope, values: readonly string[]): ToolOutcome {
  for (const value of values) {
    const edge = edgeByRef(scope, value);
    if (!edge) return { ok: false, summary: "The diagram element no longer exists." };
    const result = commit(scope, { type: "reverseEdge", id: edge.id });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  }
  return { ok: true, summary: `Reversed ${values.length} connections.`, data: { reversed: values.length } };
}

function groupCards(scope: ToolScope, values: readonly string[]): ToolOutcome {
  const blocked = mutable(scope, values);
  if (blocked) return { ok: false, summary: blocked };
  const ids = values.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const result = commit(scope, { type: "groupNodes", ids, groupId: scope.createId("g") });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: "Grouped the cards.", data: { ids } };
}

function ungroupCards(scope: ToolScope, values: readonly string[]): ToolOutcome {
  const blocked = mutable(scope, values);
  if (blocked) return { ok: false, summary: blocked };
  const ids = values.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const result = commit(scope, { type: "ungroupNodes", ids });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: "Ungrouped the cards.", data: { ids } };
}

function addContainer(scope: ToolScope, args: z.infer<typeof createContainer>): ToolOutcome {
  if (!isShapeId(args.type) || !shapes[args.type].capabilities.container) return { ok: false, summary: "Choose a registered container shape." };
  const children = (args.children ?? []).flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  if (args.children && children.length !== args.children.length) return { ok: false, summary: "The diagram element no longer exists." };
  const blocked = children.length ? hiddenMessage(scope, children) : null;
  if (blocked) return { ok: false, summary: blocked };
  const id = scope.createId("n");
  const position = findFreeOrigin(scope.diagram.nodes, shapes[args.type].size);
  let node = createShape(args.type, id, position);
  if (args.label != null) node = { ...node, data: { ...node.data, label: args.label } };
  const added = commit(scope, { type: "addNode", node });
  if (!added.ok) return { ok: false, summary: added.message, fatal: added.fatal };
  remember(scope, args.ref, id);
  if (children.length) {
    const parented = commit(scope, { type: "setParent", ids: children, parentId: id });
    if (!parented.ok) return { ok: false, summary: parented.message, fatal: parented.fatal };
  }
  if (args.fit !== false && children.length) {
    const container = scope.diagram.nodes.find((item) => item.id === id);
    const members = scope.diagram.nodes.filter((item) => item.parentId === id);
    const fitted = container ? fittedContainer(container, members) : null;
    if (fitted) {
      const resized = commit(scope, { type: "resizeNode", id, size: fitted.size, position: fitted.position });
      if (!resized.ok) return { ok: false, summary: resized.message, fatal: resized.fatal };
    }
  }
  return { ok: true, summary: `Created ${node.data.label || shapes[args.type].name}.`, data: { id, children } };
}

function reparentCards(scope: ToolScope, args: z.infer<typeof reparent>): ToolOutcome {
  const blocked = mutable(scope, args.ids);
  if (blocked) return { ok: false, summary: blocked };
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const parent = args.parentId == null ? null : nodeByRef(scope, args.parentId);
  if (args.parentId != null && !parent) return { ok: false, summary: "The diagram element no longer exists." };
  if (parent && !shapes[parent.type].capabilities.container) return { ok: false, summary: "A card can only belong to a container." };
  if (wouldCycle(scope.diagram.nodes, ids, parent?.id ?? null)) return { ok: false, summary: "Containers cannot contain themselves." };
  const result = commit(scope, { type: "setParent", ids, parentId: parent?.id ?? null });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: "Updated container membership.", data: { ids, parentId: parent?.id ?? null } };
}

function alignCards(scope: ToolScope, args: z.infer<typeof align>): ToolOutcome {
  const blocked = hiddenMessage(scope, args.ids);
  if (blocked) return { ok: false, summary: blocked };
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const result = commit(scope, { type: "alignNodes", ids, alignment: args.alignment });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: "Aligned the cards.", data: { ids } };
}

function distributeCards(scope: ToolScope, args: z.infer<typeof distribute>): ToolOutcome {
  const blocked = hiddenMessage(scope, args.ids);
  if (blocked) return { ok: false, summary: blocked };
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const result = commit(scope, { type: "distributeNodes", ids, axis: args.axis });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: "Distributed the cards.", data: { ids } };
}

function reorderCards(scope: ToolScope, args: z.infer<typeof reorder>): ToolOutcome {
  const blocked = mutable(scope, args.ids);
  if (blocked) return { ok: false, summary: blocked };
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const result = commit(scope, { type: "reorderNodes", ids, operation: args.operation });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: "Reordered the cards.", data: { ids } };
}

function fitCards(scope: ToolScope, values: readonly string[]): ToolOutcome {
  const blocked = mutable(scope, values);
  if (blocked) return { ok: false, summary: blocked };
  for (const value of values) {
    const node = nodeByRef(scope, value);
    if (!node) return { ok: false, summary: "The diagram element no longer exists." };
    if (shapes[node.type].capabilities.contentSizing) {
      const result = commit(scope, { type: "fitText", id: node.id, grip: { x: 1, y: 1 } });
      if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
      continue;
    }
    if (shapes[node.type].capabilities.container) {
      const direct = descendantsOf(scope.diagram.nodes, [node.id]).filter((child) => child.parentId === node.id);
      const fitted = fittedContainer(node, direct);
      if (!fitted) continue;
      const result = commit(scope, { type: "resizeNode", id: node.id, size: fitted.size, position: fitted.position });
      if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
    }
  }
  return { ok: true, summary: "Fit the requested cards.", data: { ids: values } };
}

function layoutCards(scope: ToolScope, args: z.infer<typeof layout>): ToolOutcome {
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  if (ids.length !== args.ids.length) return { ok: false, summary: "The diagram element no longer exists." };
  const placed = layoutPositions(scope.diagram.nodes, ids, args.strategy, scope.diagram.edges, args.gap);
  if (!placed.positions.size) {
    return { ok: true, summary: placed.note ?? "The selected cards did not need to move.", data: { moved: 0, skipped: placed.skipped, note: placed.note ?? null } };
  }
  const result = commit(scope, { type: "moveNodes", positions: [...placed.positions].map(([id, position]) => ({ id, position })) });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: placed.note ?? `Arranged ${ids.length} cards.`, data: { moved: placed.positions.size, skipped: placed.skipped, note: placed.note ?? null } };
}

function replaceCard(scope: ToolScope, args: z.infer<typeof replaceType>): ToolOutcome {
  const node = nodeByRef(scope, args.id);
  if (!node) return { ok: false, summary: "The diagram element no longer exists." };
  const blocked = hiddenMessage(scope, [node.id]);
  if (blocked) return { ok: false, summary: blocked };
  if (!isShapeId(args.type)) return { ok: false, summary: `${args.type} is not a registered shape.` };
  const result = commit(scope, { type: "setNodeType", id: node.id, shapeType: args.type as ShapeId, label: args.label });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: `Replaced ${node.id} with ${shapes[args.type].name}.`, data: { id: node.id, type: args.type } };
}

export function geometryBaseline(diagram: Diagram) {
  return new Set(analyzeDiagram(diagram).map(diagnosticKey));
}

export function introducedDiagnostics(scope: ToolScope) {
  return diagnostics(scope).introduced.map((item) => item.kind);
}
