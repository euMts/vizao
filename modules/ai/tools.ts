import { z } from "zod";
import { inputLimits } from "@/lib/input-limits";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { cloneFragment, getFragment } from "@/modules/diagram/domain/fragments";
import { containerContentBounds, descendantsOf, isContainer, isEffectivelyHidden, isEffectivelyLocked, nodesById, parentChain, wouldCycle } from "@/modules/diagram/domain/membership";
import { attachmentLocation, createShape, type Diagram, type DiagramEdge, type DiagramNode, type EdgeEndpoint, type Point } from "@/modules/diagram/domain/schema";
import type { OutlineLocation } from "@/modules/diagram/domain/shape-definition";
import { isShapeId, searchShapes, shapes, type ShapeId } from "@/modules/diagram/domain/shapes";
import { createRouteIndex } from "@/modules/diagram/geometry/route-index";
import { cardPaintCapabilities, fitIconLabel, fitShapeLabel } from "@/modules/diagram/geometry/text-layout";
import { getEdgeLength } from "@/modules/diagram/geometry/routes";
import { getNodeBounds } from "@/modules/diagram/geometry/primitives";
import { analyzeDiagram, geometrySeverity, type Diagnostic } from "@/modules/diagram/geometry/analysis";
import { alignModes, distributeModes } from "@/modules/diagram/geometry/arrange";
import { commandEffectsViolation } from "./scope";
import { describeFallback } from "./summary";
import { findFreeOrigin, layoutPositions, layoutStrategies } from "./layout";
import type { AiTrace } from "./trace";
import { fittedContainer, reserveContainerTitleCorridor, containerPlacements } from "@/modules/diagram/domain/container-layout";

export type ToolScope = {
  diagram: Diagram;
  selection: readonly string[];
  operations: DiagramCommand[];
  refs: Map<string, string>;
  baseline: ReadonlyMap<string, readonly number[]>;
  createId: (prefix: string) => string;
  maxOperations: number;
  pinned: Set<string>;
  createdNodes: Set<string>;
  createdEdges: Set<string>;
  notice?: string;
  trace?: AiTrace;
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

const colorSchema = z.string().regex(inputLimits.color.pattern);
const cardPaint = {
  fill: colorSchema.optional().describe("Background color (#rrggbb) for shapes that support fill. Use a light tint of the category color."),
  border: colorSchema.optional().describe("Border color (#rrggbb) for shapes that support borders. Use the category color."),
};
const createNodes = z.strictObject({
  nodes: z.array(z.strictObject({
    ref: refSchema.optional(),
    type: z.string().min(1).max(inputLimits.id.maxLength),
    fallback: z.enum(["database", "rectangle"]).optional(),
    label: z.string().max(inputLimits.cardTitle.maxLength).optional(),
    position: pointSchema.optional(),
    positionConstraint: z.enum(["fixed", "preferred"]).optional(),
    parent: z.string().min(1).max(inputLimits.id.maxLength).optional(),
    ...cardPaint,
  })).min(1).max(batch),
});
const updateNodes = z.strictObject({
  updates: z.array(z.strictObject({
    id: z.string().min(1).max(inputLimits.id.maxLength),
    label: z.string().max(inputLimits.cardTitle.maxLength).optional(),
    textColor: colorSchema.optional(),
    ...cardPaint,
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
    kind: z.enum(["straight", "orthogonal", "curved"]).optional(),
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
  expandParent: z.boolean().optional(),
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
  fallback: z.enum(["database", "rectangle"]).optional(),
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
  tool("create_nodes", "Create cards. For technologies missing from search, provide the requested label and a generic fallback (database or rectangle). Omit position to place a card in free space. Use ref to name a card for later tools in this request. Set fill and border to color cards by category; icon and text cards ignore them.", createNodes),
  tool("update_nodes", "Change labels, label formatting, or fill and border colors for existing cards. Icon and text cards ignore fill and border.", updateNodes),
  tool("move_nodes", "Move existing cards to explicit positions. Do not include cards the user did not ask to move.", moveNodes),
  tool("resize_nodes", "Resize existing cards.", resizeNodes),
  tool("rotate_nodes", "Rotate cards that support rotation.", rotateNodes),
  tool("delete_nodes", "Delete only the listed cards and their incident/dependent connections automatically. Never list connections separately for card deletion. A container deletion leaves its children in place.", ids),
  tool("duplicate_nodes", "Duplicate the listed cards and the connections between them.", duplicateNodes),
  tool("create_edges", "Connect cards. Set kind to straight, orthogonal, or curved when the user requested that route. Omit kind for an orthogonal route.", createEdges),
  tool("update_edges", "Change a connection label or its automatic route kind.", updateEdges),
  tool("delete_edges", "Delete the listed connections in a standalone connection-only request.", ids),
  tool("reverse_edges", "Reverse the listed connections.", ids),
  tool("group_nodes", "Group at least two cards so they select and move together.", ids),
  tool("ungroup_nodes", "Remove the listed cards from their groups.", ids),
  tool("create_container", "Create a container around the listed existing cards, preserving their connections. Selected members may be rearranged to fit. Set expandParent only if the user authorizes resizing the enclosing container.", createContainer),
  tool("reparent_nodes", "Set or clear container membership without moving cards.", reparent),
  tool("align_nodes", "Align the listed cards. Locked cards are skipped by the diagram command.", align),
  tool("distribute_nodes", "Distribute the listed cards with equal gaps.", distribute),
  tool("reorder_nodes", "Change the stacking order of the listed cards.", reorder),
  tool("fit_nodes_to_content", "Fit text to its content, or grow a container around its children.", ids),
  tool("layout_nodes", "Arrange listed cards by sibling level; include containers to organize their contents and fit their frames automatically. A fully selected set of children also permits fitting its parent. horizontal, vertical, grid, hierarchical, or incremental.", layout),
  tool("replace_node_type", "Replace a card with another registered shape and keep its id and compatible connections. If the technology has no shape, provide its exact label and a generic fallback (database or rectangle).", replaceType),
] as const;

const definitions = new Map(aiToolDefinitions.map((item) => [item.name, item]));

export function toolCatalog() {
  return aiToolDefinitions.map(({ name, description, parameters }) => ({ name, description, parameters }));
}

function commit(scope: ToolScope, command: DiagramCommand): { ok: true } | { ok: false; message: string; fatal?: boolean } {
  if (scope.operations.length >= scope.maxOperations) {
    return { ok: false, message: "This request reached the operation limit.", fatal: true };
  }
  // MongoDB represents nested undefined fields as null. Validate the same
  // JSON command that will be stored and replayed by the editor.
  const replayable = JSON.parse(JSON.stringify(command)) as DiagramCommand;
  const result = editDiagram(scope.diagram, replayable);
  if (!result.ok) {
    scope.trace?.record("operation.rejected", { command: replayable, result });
    return { ok: false, message: result.message };
  }
  const violation = commandEffectsViolation(scope.diagram, result.diagram, replayable);
  if (violation) return { ok: false, message: violation };
  if (result.diagram !== scope.diagram) {
    scope.diagram = result.diagram;
    scope.operations.push(replayable);
  }
  scope.trace?.state("operation.result", scope.diagram, scope.operations, { command: replayable });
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

function diagnosticKey(item: Diagnostic, diagram: Diagram) {
  const severity = geometrySeverity(item, diagram);
  if ("nodeIds" in item) return `${severity}:${item.kind}:${[...item.nodeIds].sort().join(":")}`;
  if ("edgeIds" in item) return `${severity}:${item.kind}:${[...item.edgeIds].sort().join(":")}`;
  return `${severity}:${item.kind}:${item.edgeId}:${item.nodeId}`;
}

function magnitude(item: Diagnostic) {
  if ("length" in item) return item.length;
  if ("extent" in item && item.extent !== undefined) return item.extent;
  if ("distance" in item) return item.clearance - item.distance;
  return 1;
}

function diagnosticGroups(diagram: Diagram) {
  const groups = new Map<string, Diagnostic[]>();
  for (const item of analyzeDiagram(diagram)) {
    const key = diagnosticKey(item, diagram);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  for (const group of groups.values()) group.sort((a, b) => magnitude(b) - magnitude(a));
  return groups;
}

export function geometryReport(scope: ToolScope) {
  let preexisting = 0;
  const introduced = [...diagnosticGroups(scope.diagram)].flatMap(([key, items]) => {
    const baseline = scope.baseline.get(key) ?? [];
    return items.flatMap((item, index) => {
      const previous = baseline[index];
      const amount = magnitude(item);
      if (previous !== undefined && amount <= previous + 0.25) {
        if (geometrySeverity(item, scope.diagram) !== "informational") preexisting += 1;
        return [];
      }
      return [{ ...item, key, severity: geometrySeverity(item, scope.diagram),
        regression: previous === undefined ? "new" as const : "worsened" as const, amount, previous }];
    });
  });
  return { introduced, preexisting, baseline: [...scope.baseline.values()].reduce((total, occurrences) => total + occurrences.length, 0) };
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
  const pinned = new Set(scope.pinned);
  const createdNodes = new Set(scope.createdNodes);
  const createdEdges = new Set(scope.createdEdges);
  const notice = scope.notice;
  const result = runTool(scope, definition.name, parsed.data);
  if (!result.ok) {
    scope.trace?.state("tool.rollback.before", scope.diagram, scope.operations, { name, result });
    scope.diagram = saved;
    scope.operations.length = count;
    scope.refs.clear();
    for (const [key, value] of refs) scope.refs.set(key, value);
    scope.pinned.clear();
    for (const id of pinned) scope.pinned.add(id);
    scope.createdNodes.clear();
    for (const id of createdNodes) scope.createdNodes.add(id);
    scope.createdEdges.clear();
    for (const id of createdEdges) scope.createdEdges.add(id);
    scope.notice = notice;
    scope.trace?.state("tool.rollback.after", scope.diagram, scope.operations, { name, result });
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
      const report = geometryReport(scope);
      return { ok: true, summary: report.introduced.length ? "New geometry issues were found." : "No new geometry issues were found.", data: { ...report, introduced: report.introduced.slice(0, 30) } };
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
  const fallbacks: { id: string; label: string; type: ShapeId }[] = [];
  for (const item of args.nodes) {
    const type = technologyType(item);
    if (!type) return { ok: false, summary: "Choose a registered shape or specify a generic shape and the technology label." };
    const id = scope.createId("n");
    let node = createShape(type, id, item.position ?? { x: 0, y: 0 });
    if (item.label != null) node = { ...node, data: { ...node.data, label: item.label } };
    node = fitShapeLabel({ ...node, style: { ...node.style, ...supportedPaint(type, node.data.label, item) } });
    // A requested position keeps the card centered where it was asked; free placement uses the fitted size.
    if (!item.position) node = { ...node, position: findFreeOrigin(scope.diagram.nodes, node.size) };
    const added = commit(scope, { type: "addNode", node });
    if (!added.ok) return { ok: false, summary: added.message, fatal: added.fatal };
    remember(scope, item.ref, id);
    scope.createdNodes.add(id);
    if (item.position && item.positionConstraint !== "preferred") scope.pinned.add(id);
    created.push(id);
    if (type !== item.type && item.label) fallbacks.push({ id, label: item.label, type });
    if (item.parent) {
      const parent = nodeByRef(scope, item.parent);
      if (!parent || !shapes[parent.type].capabilities.container) return { ok: false, summary: "A card can only belong to a container." };
      const parented = commit(scope, { type: "setParent", ids: [id], parentId: parent.id });
      if (!parented.ok) return { ok: false, summary: parented.message, fatal: parented.fatal };
    }
  }
  return { ok: true, summary: `Created ${created.length} cards.`, data: { ids: created, fallbacks } };
}

/** Keeps only the paint the card supports: text and stacked icon cards ignore fill and border colors. */
function supportedPaint(type: ShapeId, label: string, paint: { fill?: string; border?: string }) {
  const capabilities = cardPaintCapabilities(type, label);
  return {
    ...(paint.fill && capabilities.fill ? { fill: paint.fill } : {}),
    ...(paint.border && capabilities.border ? { border: paint.border } : {}),
  };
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
      ...supportedPaint(node.type, item.label ?? node.data.label, item),
      ...(item.fontSize ? { fontSize: item.fontSize } : {}),
    };
    const result = item.label != null
      ? commit(scope, { type: "updateNode", id: node.id, label: item.label, style })
      : commit(scope, { type: "styleNode", id: node.id, style });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
    if (item.label != null) {
      const grown = fitLabel(scope, node.id);
      if (grown) return grown;
    }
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
  for (const position of positions) scope.pinned.add(position.id);
  return { ok: true, summary: `Moved ${positions.length} cards.`, data: { moved: positions.length } };
}

/** Grows a card that tools sized or labeled until its whole label fits; returns a failure only. */
function fitLabel(scope: ToolScope, id: string): ToolOutcome | null {
  const current = nodeByRef(scope, id);
  if (!current) return null;
  const fitted = fitIconLabel(fitShapeLabel(current));
  if (fitted === current) return null;
  const grown = commit(scope, { type: "resizeNode", id, size: fitted.size, position: fitted.position });
  return grown.ok ? null : { ok: false, summary: grown.message, fatal: grown.fatal };
}

function resizeCards(scope: ToolScope, args: z.infer<typeof resizeNodes>): ToolOutcome {
  const blocked = mutable(scope, args.updates.map((item) => item.id));
  if (blocked) return { ok: false, summary: blocked };
  for (const item of args.updates) {
    const node = nodeByRef(scope, item.id);
    if (!node) return { ok: false, summary: "The diagram element no longer exists." };
    const result = commit(scope, { type: "resizeNode", id: node.id, size: { width: item.width, height: item.height } });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
    // A requested size never hides the label: the card grows until the whole label fits.
    const grown = fitLabel(scope, node.id);
    if (grown) return grown;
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

function connection(scope: ToolScope, source: string, target: string, label?: string, kind: "straight" | "orthogonal" | "curved" = "orthogonal"): DiagramEdge | string {
  const from = nodeByRef(scope, source);
  const to = nodeByRef(scope, target);
  if (!from || !to) return "The diagram element no longer exists.";
  if (!shapes[from.type].capabilities.connect || !shapes[to.type].capabilities.connect) return "One of these cards cannot be connected.";
  const dx = to.position.x + to.size.width / 2 - from.position.x - from.size.width / 2;
  const dy = to.position.y + to.size.height / 2 - from.position.y - from.size.height / 2;
  const [sourceSide, targetSide]: [OutlineLocation["side"], OutlineLocation["side"]] = Math.abs(dx) >= Math.abs(dy)
    ? dx >= 0 ? ["right", "left"] : ["left", "right"]
    : dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
  function endpoint(node: DiagramNode, side: OutlineLocation["side"]): EdgeEndpoint {
    const port = node.ports.find((port) => port.side === side && port.offset === 0.5)
      ?? node.ports.find((port) => port.side === side);
    return port ? { kind: "attached", nodeId: node.id, portId: port.id }
      : { kind: "attached", nodeId: node.id, side, offset: 0.5 };
  }
  const edge: DiagramEdge = {
    id: scope.createId("e"),
    source: endpoint(from, sourceSide),
    target: endpoint(to, targetSide),
    route: { mode: "auto", kind },
    avoidObstacles: true,
    style: {},
    ...(label ? { data: { label } } : {}),
  };
  if (!scope.diagram.edges.length) return edge;
  const routes = createRouteIndex(scope.trace ? (decision) => scope.trace?.record("production.cache", decision) : undefined);
  const offenses = (candidate: DiagramEdge) => {
    const diagram = { ...scope.diagram, edges: [...scope.diagram.edges, candidate] };
    const diagnostics = analyzeDiagram(diagram, { connectionId: candidate.id, routes });
    scope.trace?.record("routing.candidate", { candidate, diagnostics });
    return diagnostics.reduce((score, item) => {
      const severity = geometrySeverity(item, diagram);
      return score + (severity === "error" ? 1000000 : severity === "warning" ? 1 : 0);
    }, 0);
  };
  let best = edge;
  let score = offenses(edge);
  if (!score) return best;

  // The tool has no explicit port input. Try other registered sides for this
  // new connection before reconsidering its card placement.
  const sides = ["top", "right", "bottom", "left"] as const;
  const alternatives = [
    ...sides.filter((side) => side !== sourceSide).map((side) => ({ ...edge, source: endpoint(from, side) })),
    ...sides.filter((side) => side !== targetSide).map((side) => ({ ...edge, target: endpoint(to, side) })),
    ...sides.filter((side) => side !== sourceSide).flatMap((start) => sides.filter((side) => side !== targetSide)
      .map((end) => ({ ...edge, source: endpoint(from, start), target: endpoint(to, end) }))),
  ];
  for (const candidate of alternatives) {
    const rating = offenses(candidate);
    if (rating >= score || !editDiagram(scope.diagram, { type: "connectPorts", edge: candidate }).ok) continue;
    best = candidate;
    score = rating;
    if (!score) break;
  }
  return best;
}

function connectCards(scope: ToolScope, args: z.infer<typeof createEdges>): ToolOutcome {
  const values = args.edges.flatMap((edge) => [edge.source, edge.target]);
  const blocked = hiddenMessage(scope, values);
  if (blocked) return { ok: false, summary: blocked };
  const ids: string[] = [];
  for (const item of args.edges) {
    const edge = connection(scope, item.source, item.target, item.label, item.kind);
    if (typeof edge === "string") return { ok: false, summary: edge };
    const result = commit(scope, { type: "connectPorts", edge });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
    scope.createdEdges.add(edge.id);
    ids.push(edge.id);
  }
  settleCreatedGeometry(scope);
  return { ok: true, summary: `Added ${ids.length} connections.`, data: { ids } };
}

function routeMatches(edge: DiagramEdge, route: DiagramEdge["route"]) {
  if (edge.route.mode !== route.mode || edge.route.kind !== route.kind) return false;
  return edge.route.mode === "auto" || JSON.stringify(edge.route) === JSON.stringify(route);
}

function alreadyStyled(count: number, kind: string) {
  const noun = count === 1 ? "connection" : "connections";
  const verb = count === 1 ? "uses" : "use";
  return `All ${count} ${noun} already ${verb} the ${kind} style. No changes were necessary.`;
}

function editConnections(scope: ToolScope, args: z.infer<typeof updateEdges>): ToolOutcome {
  let updated = 0;
  let unchanged = 0;
  const kinds = new Set<string>();
  for (const item of args.updates) {
    const edge = edgeByRef(scope, item.id);
    if (!edge) return { ok: false, summary: "The diagram element no longer exists." };
    if (item.kind) kinds.add(item.kind);
    const route = item.kind ? { mode: "auto" as const, kind: item.kind } : edge.route;
    const labelSame = item.label === undefined || item.label === (edge.data?.label ?? "");
    if (routeMatches(edge, route) && labelSame) {
      unchanged += 1;
      continue;
    }
    const before = scope.diagram;
    const result = commit(scope, { type: "updateEdge", id: edge.id, route, label: item.label });
    if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
    if (scope.diagram === before) unchanged += 1;
    else updated += 1;
  }
  if (!updated) {
    const kind = kinds.size === 1 ? [...kinds][0] : undefined;
    const summary = kind && unchanged === args.updates.length ? alreadyStyled(unchanged, kind) : "No changes were necessary.";
    scope.notice = summary;
    return { ok: true, summary, data: { updated: 0, unchanged } };
  }
  scope.notice = undefined;
  return { ok: true, summary: `Updated ${updated} connections.`, data: { updated, unchanged } };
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
  const existing = args.ref ? nodeByRef(scope, args.ref) : undefined;
  if (existing && isContainer(existing) && existing.type === args.type && children.every((id) => scope.diagram.nodes.find((node) => node.id === id)?.parentId === existing.id)) {
    return { ok: true, summary: "The requested container is already present.", data: { id: existing.id, children } };
  }
  if (existing) return { ok: false, summary: "The container reference already belongs to another element." };
  const id = scope.createId("n");
  const position = findFreeOrigin(scope.diagram.nodes, shapes[args.type].size);
  let node = { ...createShape(args.type, id, position), compactTitle: true as const };
  if (args.label != null) node = { ...node, data: { ...node.data, label: args.label } };
  const command = { type: "wrapNodes", node, ids: children, fit: args.fit, fixedIds: [...scope.pinned] } as const;
  const initial = scope.diagram;
  const count = scope.operations.length;
  let added = commit(scope, command);
  const parents = new Set(children.map((id) => initial.nodes.find((item) => item.id === id)?.parentId));
  const parentId = parents.size === 1 ? [...parents][0] : undefined;
  const members = [...initial.nodes.filter((item) => children.includes(item.id)), ...descendantsOf(initial.nodes, children)];
  const memberIds = new Set(members.map(({ id }) => id));
  const movable = members.every((item) => !scope.pinned.has(item.id) && !isEffectivelyLocked(initial.nodes, item.id) && !isEffectivelyHidden(initial.nodes, item.id) &&
    (!item.groupId || initial.nodes.every((other) => other.groupId !== item.groupId || memberIds.has(other.id))));
  const directBlocked = added.ok && introducedDiagnostics(scope).some((issue) => issue.severity === "error");
  if (((!added.ok && !added.fatal) || directBlocked) && args.fit !== false && parentId && movable && children.length > 1) {
    const failure = added.ok ? { ok: false as const, message: "The selected cards cannot be grouped safely inside the current container. Existing connections and unrelated cards were preserved." } : added;
    let best: { diagram: Diagram; commands: DiagramCommand[]; score: number } | undefined;
    for (const strategy of ["horizontal", "vertical", "grid"] as const) {
      scope.diagram = initial;
      scope.operations.length = count;
      const placed = layoutPositions(initial.nodes, children, strategy, initial.edges, 40);
      if (placed.positions.size && !commit(scope, { type: "moveNodes", positions: [...placed.positions].map(([id, position]) => ({ id, position })) }).ok) continue;
      const arrangedDiagram = scope.diagram;
      const arrangedCommands = scope.operations.slice(count);
      const arrangedMembers = arrangedDiagram.nodes.filter(({ id }) => memberIds.has(id));
      const fitted = fittedContainer(node, arrangedMembers);
      const candidate = { ...node, ...fitted, parentId };
      const offsets = containerPlacements(candidate, arrangedMembers, arrangedDiagram.nodes, [...scope.pinned], true);
      if (!offsets.length && args.expandParent) offsets.push({ x: 0, y: 0 });
      for (const offset of offsets) {
        scope.diagram = arrangedDiagram;
        scope.operations.splice(count, scope.operations.length - count, ...arrangedCommands);
        if ((offset.x || offset.y) && !commit(scope, { type: "moveNodes", positions: arrangedMembers.map(({ id, position }) => ({ id, position: { x: position.x + offset.x, y: position.y + offset.y } })) }).ok) continue;
        let result = commit(scope, command);
        if (!result.ok && args.expandParent) {
          const parent = scope.diagram.nodes.find(({ id }) => id === parentId)!;
          if (!scope.pinned.has(parentId) && !isEffectivelyLocked(scope.diagram.nodes, parentId)) {
            const currentMembers = scope.diagram.nodes.filter(({ id }) => memberIds.has(id));
            const futureChild = { ...node, ...fittedContainer(node, currentMembers), parentId };
            const direct = scope.diagram.nodes.filter((child) => child.parentId === parentId && !memberIds.has(child.id));
            const fittedParent = fittedContainer({ ...parent, compactTitle: true }, [...direct, futureChild]);
            if (fittedParent && commit(scope, { type: "resizeNode", id: parentId, ...fittedParent, compactTitle: true }).ok) result = commit(scope, command);
          }
        }
        if (!result.ok || introducedDiagnostics(scope).some((issue) => issue.severity === "error")) continue;
        const score = layoutQuality(scope.diagram, initial);
        if (!best || score < best.score) best = { diagram: scope.diagram, commands: scope.operations.slice(count), score };
      }
    }
    scope.diagram = best?.diagram ?? initial;
    scope.operations.splice(count, scope.operations.length - count, ...(best?.commands ?? []));
    added = best ? { ok: true } : failure;
  }
  if (!added.ok) return { ok: false, summary: added.message, fatal: added.fatal };

  remember(scope, args.ref, id);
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
  const blocked = mutable(scope, args.ids);
  if (blocked) return { ok: false, summary: blocked };
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  const result = commit(scope, { type: "alignNodes", ids, alignment: args.alignment });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  return { ok: true, summary: "Aligned the cards.", data: { ids } };
}

function distributeCards(scope: ToolScope, args: z.infer<typeof distribute>): ToolOutcome {
  const blocked = mutable(scope, args.ids);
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
  const byId = nodesById(scope.diagram.nodes);
  const ordered = [...values].sort((a, b) => parentChain(byId, nodeByRef(scope, b)!.id).length - parentChain(byId, nodeByRef(scope, a)!.id).length);
  for (const value of ordered) {
    const node = nodeByRef(scope, value);
    if (!node) return { ok: false, summary: "The diagram element no longer exists." };
    if (shapes[node.type].capabilities.contentSizing) {
      const result = commit(scope, { type: "fitText", id: node.id, grip: { x: 1, y: 1 } });
      if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
      continue;
    }
    if (shapes[node.type].capabilities.container) {
      const result = fitContainer(scope, node);
      if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
    }
  }
  return { ok: true, summary: "Fit the requested cards.", data: { ids: values } };
}

function fitContainer(scope: ToolScope, node: DiagramNode) {
  const members = descendantsOf(scope.diagram.nodes, [node.id]);
  const fitted = fittedContainer({ ...node, compactTitle: true }, members.filter((child) => child.parentId === node.id));
  const candidate = reserveContainerTitleCorridor({ ...node, ...fitted, compactTitle: true }, members, scope.diagram.nodes, scope.diagram.edges);
  return commit(scope, { type: "resizeNode", id: node.id, position: candidate.position, size: candidate.size, compactTitle: true });
}

function layoutQuality(diagram: Diagram, initial: Diagram) {
  const nodes = nodesById(diagram.nodes);
  const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
  const crossings = analyzeDiagram(diagram).filter((item) => item.kind === "edge-crossing").length;
  const length = diagram.edges.reduce((total, edge) => total + getEdgeLength(edge, nodes, edges), 0);
  const aspect = diagram.nodes.filter(isContainer).reduce((total, node) => total + Math.max(0, node.size.height / node.size.width - 1.5), 0);
  const before = nodesById(initial.nodes);
  const displacement = diagram.nodes.reduce((total, node) => {
    const previous = before.get(node.id);
    return total + (previous ? Math.hypot(node.position.x - previous.position.x, node.position.y - previous.position.y) : 0);
  }, 0);
  return crossings * 120 + length * 0.1 + aspect * 400 + displacement * 0.02;
}

function layoutCards(scope: ToolScope, args: z.infer<typeof layout>): ToolOutcome {
  if (args.strategy !== "hierarchical" || scope.diagram.nodes.length > 100) return arrangeHierarchy(scope, args, false);
  const initial = scope.diagram;
  const count = scope.operations.length;
  const blockingScore = () => introducedDiagnostics(scope).filter((issue) => issue.severity === "error").reduce((total, issue) => total + 1 + Math.min(issue.amount, 300) / 300, 0);
  let best: { outcome: ToolOutcome; diagram: Diagram; commands: DiagramCommand[]; blocking: number; quality: number } | undefined;
  const variants = [{ compact: false, stagger: 0, fitOnly: false }, { compact: true, stagger: 0, fitOnly: false }, { compact: true, stagger: (args.gap ?? 48) / 2, fitOnly: false }, { compact: false, stagger: 0, fitOnly: true }];
  for (const { compact, stagger, fitOnly } of variants) {
    scope.diagram = initial;
    scope.operations.length = count;
    const outcome = arrangeHierarchy(scope, args, compact, stagger, fitOnly);
    if (!outcome.ok) {
      if (!best) return outcome;
      continue;
    }
    if (fitOnly && scope.diagram === initial) continue;
    if (compact && blockingScore() > 0) {
      const candidate = { ...scope, operations: scope.operations.slice(count), maxOperations: scope.maxOperations - count };
      const attempts = repairPlacement(candidate, initial, introducedDiagnostics(candidate), new AbortController().signal);
      scope.diagram = candidate.diagram;
      scope.operations.splice(count, scope.operations.length - count, ...candidate.operations);
      scope.trace?.record("layout.candidate.recovery", { attempts });
    }
    const blocking = blockingScore();
    const quality = layoutQuality(scope.diagram, initial);
    if (!best || blocking < best.blocking || (blocking === best.blocking && quality < best.quality)) {
      best = { outcome, diagram: scope.diagram, commands: scope.operations.slice(count), blocking, quality };
    }
  }
  scope.diagram = best!.diagram;
  scope.operations.splice(count, scope.operations.length - count, ...best!.commands);
  return best!.outcome;
}

function arrangeHierarchy(scope: ToolScope, args: z.infer<typeof layout>, compact: boolean, stagger = 0, fitOnly = false): ToolOutcome {
  const ids = args.ids.flatMap((value) => nodeByRef(scope, value)?.id ?? []);
  if (ids.length !== args.ids.length) return { ok: false, summary: "The diagram element no longer exists." };
  const initial = scope.diagram;
  const selected = new Set(ids);
  const byId = nodesById(initial.nodes);
  for (const id of ids) {
    if (isContainer(byId.get(id)!)) {
      for (const child of descendantsOf(initial.nodes, [id])) selected.add(child.id);
    }
  }
  // Work from innermost siblings outwards, with fitted frames as outer layout units.
  const containers = initial.nodes.filter(isContainer).sort((a, b) =>
    parentChain(byId, b.id).length - parentChain(byId, a.id).length);
  const skipped = new Set<string>();
  const arrange = (parentId: string | undefined) => {
    if (fitOnly) return { ok: true } as const;
    const siblings = scope.diagram.nodes.filter((node) => node.parentId === parentId);
    const eligible = siblings.filter((node) => selected.has(node.id));
    // A hidden or fixed descendant makes the entire translation unavailable.
    const movable = eligible.filter((node) => {
      const group = node.groupId ? siblings.filter((other) => other.groupId === node.groupId) : [node];
      const members = [...group, ...descendantsOf(scope.diagram.nodes, group.map(({ id }) => id))];
      const allowed = members.every((member) => !scope.pinned.has(member.id) &&
        !isEffectivelyHidden(scope.diagram.nodes, member.id) && !isEffectivelyLocked(scope.diagram.nodes, member.id) &&
        (!member.groupId || scope.diagram.nodes.every((other) => other.groupId !== member.groupId || (selected.has(other.id) && other.parentId === member.parentId))));
      if (!allowed) skipped.add(node.id);
      return allowed;
    });
    if (movable.length < 2) return { ok: true } as const;
    const placed = layoutPositions(scope.diagram.nodes,
      movable.map(({ id }) => id), args.strategy, scope.diagram.edges, args.gap, compact, stagger);
    if (!placed.positions.size) return { ok: true } as const;
    return commit(scope, { type: "moveNodes", positions: [...placed.positions].map(([id, position]) => ({ id, position })) });
  };
  for (const container of containers) {
    const direct = initial.nodes.filter((child) => child.parentId === container.id);
    if (!direct.some((child) => selected.has(child.id))) continue;
    const arranged = arrange(container.id);
    if (!arranged.ok) return { ok: false, summary: arranged.message, fatal: arranged.fatal };
    if (!selected.has(container.id) && !direct.every((child) => selected.has(child.id))) continue;
    if (isEffectivelyLocked(scope.diagram.nodes, container.id) || isEffectivelyHidden(scope.diagram.nodes, container.id) || scope.pinned.has(container.id)) continue;
    const node = scope.diagram.nodes.find(({ id }) => id === container.id)!;
    const resized = fitContainer(scope, node);
    if (!resized.ok) return { ok: false, summary: resized.message, fatal: resized.fatal };
    selected.add(node.id);
  }
  const arranged = arrange(undefined);
  if (!arranged.ok) return { ok: false, summary: arranged.message, fatal: arranged.fatal };
  const moved = scope.diagram.nodes.filter((node) => {
    const before = byId.get(node.id)!;
    return before.position.x !== node.position.x || before.position.y !== node.position.y;
  }).length;
  return { ok: true, summary: scope.diagram === initial ? "The selected cards did not need to move." : "Arranged the requested cards and fitted their containers.", data: { moved, skipped: [...skipped] } };
}

function replaceCard(scope: ToolScope, args: z.infer<typeof replaceType>): ToolOutcome {
  const node = nodeByRef(scope, args.id);
  if (!node) return { ok: false, summary: "The diagram element no longer exists." };
  const blocked = hiddenMessage(scope, [node.id]);
  if (blocked) return { ok: false, summary: blocked };
  const type = technologyType(args, node.type);
  if (!type) return { ok: false, summary: "Choose a registered shape or specify a generic shape and the technology label." };
  const result = commit(scope, { type: "setNodeType", id: node.id, shapeType: type, label: args.label });
  if (!result.ok) return { ok: false, summary: result.message, fatal: result.fatal };
  const fallback = type !== args.type && args.label ? { id: node.id, label: args.label, type } : null;
  return {
    ok: true,
    summary: fallback ? describeFallback(fallback.label, fallback.type) : `Prepared ${args.label || shapes[type].name}.`,
    data: { id: node.id, type, fallbacks: fallback ? [fallback] : [] },
  };
}

function technologyType(args: { type: string; label?: string; fallback?: "database" | "rectangle" }, previous?: ShapeId) {
  if (isShapeId(args.type)) return args.type;
  if (!args.label?.trim()) return;
  if (/mongodb|redis|database|datastore/i.test(args.label) ||
      previous && shapes[previous].tags?.some((tag) => tag === "database" || tag === "relational database")) return "database";
  return args.fallback ?? "rectangle";
}

export function geometryBaseline(diagram: Diagram) {
  return new Map([...diagnosticGroups(diagram)].map(([key, items]) => [key, items.map(magnitude)]));
}

export function introducedDiagnostics(scope: ToolScope) {
  return geometryReport(scope).introduced.filter((item) => item.severity !== "informational");
}

function actionableScore(scope: ToolScope) {
  return introducedDiagnostics(scope).reduce((total, issue) =>
    total + (issue.severity === "error" ? 1000000 : 1) + Math.min(issue.amount, 300) / 300, 0);
}

function settleCreatedGeometry(scope: ToolScope) {
  const score = actionableScore(scope);
  if (!score) return;
  scope.trace?.state("created-geometry.before", scope.diagram, scope.operations, { score });
  const attached = new Set<string>();
  for (const id of scope.createdEdges) {
    const edge = scope.diagram.edges.find((item) => item.id === id);
    for (const endpoint of [edge?.source, edge?.target]) {
      if (endpoint?.kind === "attached" && scope.createdNodes.has(endpoint.nodeId)) attached.add(endpoint.nodeId);
    }
  }
  const movable = [...attached].filter((id) => {
    const node = scope.diagram.nodes.find((item) => item.id === id);
    return node && !scope.pinned.has(id) && !node.groupId && !isContainer(node) &&
      !isEffectivelyLocked(scope.diagram.nodes, id) && !isEffectivelyHidden(scope.diagram.nodes, id);
  });
  const saved = scope.diagram;
  const count = scope.operations.length;
  if (movable.length >= 2) {
    const placed = layoutPositions(scope.diagram.nodes, movable, "hierarchical", scope.diagram.edges, 96);
    if (placed.positions.size) {
      commit(scope, { type: "moveNodes", positions: [...placed.positions].map(([id, position]) => ({ id, position })) });
    }
  }
  spreadCreatedAnchors(scope, actionableScore(scope));
  separateCreatedEndpoints(scope);
  if (actionableScore(scope) >= score) {
    scope.diagram = saved;
    scope.operations.length = count;
  }
  scope.trace?.state("created-geometry.after", scope.diagram, scope.operations);
}

function spreadCreatedAnchors(scope: ToolScope, score: number) {
  const groups = new Map<string, { edgeId: string; side: "source" | "target"; offset: number; along: number; nodeId: string; edgeSide: "top" | "right" | "bottom" | "left" }[]>();
  for (const edge of scope.diagram.edges) {
    for (const end of ["source", "target"] as const) {
      const endpoint = edge[end];
      if (endpoint.kind !== "attached") continue;
      const node = scope.diagram.nodes.find((item) => item.id === endpoint.nodeId);
      const location = node ? attachmentLocation(endpoint, node) : undefined;
      if (!node || !location) continue;
      const other = edge[end === "source" ? "target" : "source"];
      const otherNode = other.kind === "attached" ? scope.diagram.nodes.find((item) => item.id === other.nodeId) : undefined;
      const along = otherNode
        ? (location.side === "left" || location.side === "right" ? otherNode.position.y : otherNode.position.x)
        : 0;
      const key = `${node.id}:${location.side}`;
      groups.set(key, [...(groups.get(key) ?? []), {
        edgeId: edge.id, side: end, offset: location.offset, along, nodeId: node.id, edgeSide: location.side,
      }]);
    }
  }
  const saved = scope.diagram;
  const count = scope.operations.length;
  let changed = false;
  for (const members of groups.values()) {
    const owned = members.filter((member) => scope.createdEdges.has(member.edgeId));
    if (members.length < 2 || !owned.length) continue;
    const reserved = members.filter((member) => !scope.createdEdges.has(member.edgeId)).map((member) => member.offset);
    const chosen: number[] = [];
    for (const member of [...owned].sort((a, b) => a.along - b.along || (a.edgeId < b.edgeId ? -1 : 1))) {
      const node = scope.diagram.nodes.find((item) => item.id === member.nodeId);
      if (!node || isEffectivelyLocked(scope.diagram.nodes, node.id) || isEffectivelyHidden(scope.diagram.nodes, node.id)) continue;
      let best = member.offset;
      let bestDistance = Math.min(1, ...[...reserved, ...chosen].map((offset) => Math.abs(offset - member.offset)));
      if (!reserved.length && owned.length === members.length) {
        const index = chosen.length;
        best = (index + 1) / (owned.length + 1);
        bestDistance = 1;
      } else {
        for (let step = 1; step < 12; step += 1) {
          const offset = step / 12;
          const distance = Math.min(1, ...[...reserved, ...chosen].map((used) => Math.abs(used - offset)));
          if (distance > bestDistance + 0.02) {
            best = offset;
            bestDistance = distance;
          }
        }
      }
      if (bestDistance < 0.08 || Math.abs(best - member.offset) < 0.02) {
        chosen.push(member.offset);
        continue;
      }
      const result = commit(scope, {
        type: "reconnectEdge",
        id: member.edgeId,
        side: member.side,
        endpoint: { kind: "attached", nodeId: member.nodeId, side: member.edgeSide, offset: best },
      });
      if (!result.ok) {
        chosen.push(member.offset);
        continue;
      }
      changed = true;
      chosen.push(best);
    }
  }
  if (!changed || actionableScore(scope) >= score) {
    scope.diagram = saved;
    scope.operations.length = count;
  }
}

function separateCreatedEndpoints(scope: ToolScope) {
  const sides = ["top", "right", "bottom", "left"] as const;
  let score = actionableScore(scope);
  let attempts = 0;
  for (const id of scope.createdEdges) {
    if (!score || attempts >= 32) return;
    const edge = scope.diagram.edges.find((item) => item.id === id);
    if (!edge) continue;
    for (const end of ["source", "target"] as const) {
      const endpoint = edge[end];
      if (endpoint.kind !== "attached" || !score || attempts >= 32) continue;
      const node = scope.diagram.nodes.find((item) => item.id === endpoint.nodeId);
      if (!node || isEffectivelyLocked(scope.diagram.nodes, node.id) || isEffectivelyHidden(scope.diagram.nodes, node.id)) continue;
      const current = attachmentLocation(endpoint, node);
      for (const side of sides) {
        if (current?.side === side && Math.abs(current.offset - 0.5) < 0.02) continue;
        attempts += 1;
        const port = node.ports.find((item) => item.side === side && item.offset === 0.5);
        const saved = scope.diagram;
        const count = scope.operations.length;
        const result = commit(scope, {
          type: "reconnectEdge",
          id,
          side: end,
          endpoint: port
            ? { kind: "attached", nodeId: node.id, portId: port.id }
            : { kind: "attached", nodeId: node.id, side, offset: 0.5 },
        });
        const next = result.ok ? actionableScore(scope) : score;
        if (!result.ok || next >= score) {
          scope.diagram = saved;
          scope.operations.length = count;
          continue;
        }
        score = next;
        if (!score) return;
      }
    }
  }
}

function organizedIds(scope: ToolScope) {
  const moved = new Set<string>();
  for (const command of scope.operations) {
    if (command.type === "moveNodes") command.positions.forEach(({ id }) => moved.add(id));
    if (command.type === "alignNodes" || command.type === "distributeNodes") command.ids.forEach((id) => moved.add(id));
  }
  return moved;
}

function repairContainerOverflow(scope: ToolScope, issues: ReturnType<typeof introducedDiagnostics>, signal: AbortSignal) {
  const allowed = new Set(scope.operations.flatMap((command) => command.type === "resizeNode" ? [command.id] : []));
  const moved = organizedIds(scope);
  const nodes = scope.diagram.nodes;
  const byId = nodesById(nodes);
  for (const container of nodes.filter(isContainer)) {
    const children = nodes.filter((node) => node.parentId === container.id);
    if (children.length && children.every(({ id }) => moved.has(id) && !scope.pinned.has(id))) allowed.add(container.id);
  }
  const overflowing = new Set(issues.flatMap((issue) => issue.kind === "container-overflow" ? [issue.nodeIds[1]] : []));
  const containers = nodes.filter((node) => overflowing.has(node.id) && allowed.has(node.id) &&
    !scope.pinned.has(node.id) && !isEffectivelyLocked(nodes, node.id) && !isEffectivelyHidden(nodes, node.id))
    .sort((a, b) => parentChain(byId, b.id).length - parentChain(byId, a.id).length).slice(0, 8);
  if (!containers.length || signal.aborted) return 0;
  const saved = scope.diagram;
  const count = scope.operations.length;
  const score = actionableScore(scope);
  let attempts = 0;
  for (const container of containers) {
    if (signal.aborted) break;
    attempts += 1;
    const node = scope.diagram.nodes.find(({ id }) => id === container.id)!;
    if (!fitContainer(scope, node).ok) break;
  }
  if (signal.aborted || actionableScore(scope) >= score) {
    scope.diagram = saved;
    scope.operations.length = count;
  }
  return attempts;
}

export function repairPlacement(scope: ToolScope, original: Diagram, issues: ReturnType<typeof introducedDiagnostics>, signal: AbortSignal) {
  const fitted = repairContainerOverflow(scope, issues, signal);
  if (fitted) issues = introducedDiagnostics(scope);
  const originals = new Map(original.nodes.map((node) => [node.id, node.type]));
  const organized = organizedIds(scope);
  if (!issues.length) return fitted;
  const edges = new Map(scope.diagram.edges.map((edge) => [edge.id, edge]));
  const involved = new Set<string>();
  for (const issue of issues) {
    if ("nodeIds" in issue) issue.nodeIds.forEach((id) => involved.add(id));
    if ("nodeId" in issue) involved.add(issue.nodeId);
    const edgeIds = "edgeIds" in issue ? issue.edgeIds : "edgeId" in issue ? [issue.edgeId] : [];
    for (const id of edgeIds) {
      const edge = edges.get(id);
      for (const end of [edge?.source, edge?.target]) if (end?.kind === "attached") involved.add(end.nodeId);
    }
  }
  const diagram = scope.diagram;
  const score = (items: typeof issues) => items.reduce((total, issue) =>
    total + (issue.severity === "error" ? 1000000 : 1) + Math.min(issue.amount, 300) / 300, 0);
  let bestScore = score(issues);
  let best: Extract<DiagramCommand, { type: "moveNodes" }> | undefined;
  let attempts = 0;
  const budget = diagram.nodes.length > 100 ? 6 : 16;
  for (const node of diagram.nodes) {
    if (!involved.has(node.id) || scope.pinned.has(node.id) || (originals.get(node.id) === node.type && !organized.has(node.id)) || node.groupId || isContainer(node) ||
        isEffectivelyLocked(diagram.nodes, node.id) || isEffectivelyHidden(diagram.nodes, node.id)) continue;
    const parent = diagram.nodes.find(({ id }) => id === node.parentId);
    const bounds = getNodeBounds(node);
    const offsets = { x: node.position.x - bounds.left, y: node.position.y - bounds.top };
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    const candidates: Point[] = [];
    if (parent) {
      const region = containerContentBounds(parent);
      for (const x of [region.left + 16, (region.left + region.right - width) / 2, region.right - width - 16]) {
        for (const y of [region.top + 16, (region.top + region.bottom - height) / 2, region.bottom - height - 16]) {
          if (x >= region.left && x + width <= region.right && y >= region.top && y + height <= region.bottom) {
            candidates.push({ x: x + offsets.x, y: y + offsets.y });
          }
        }
      }
    } else {
      const free = findFreeOrigin(diagram.nodes.filter(({ id }) => id !== node.id), { width, height });
      candidates.push({ x: free.x + offsets.x, y: free.y + offsets.y });
      for (const distance of [32, 96, 192]) {
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          candidates.push({ x: node.position.x + dx * distance, y: node.position.y + dy * distance });
        }
      }
    }
    candidates.sort((a, b) => Math.hypot(a.x - node.position.x, a.y - node.position.y) -
      Math.hypot(b.x - node.position.x, b.y - node.position.y));
    for (const position of candidates) {
      if (signal.aborted || attempts >= budget) break;
      const command = { type: "moveNodes", positions: [{ id: node.id, position }] } as const;
      const moved = editDiagram(diagram, command);
      if (!moved.ok || moved.diagram === diagram) continue;
      attempts += 1;
      const after = introducedDiagnostics({ ...scope, diagram: moved.diagram });
      const rating = score(after);
      scope.trace?.state("recovery.candidate", moved.diagram, scope.operations, { command, diagnostics: after, rating, bestScore });
      if (rating >= bestScore) continue;
      bestScore = rating;
      best = command;
      if (!after.length) break;
    }
    if (bestScore === 0 || attempts >= budget || signal.aborted) break;
  }
  if (best && !signal.aborted) commit(scope, best);
  return fitted + attempts;
}
