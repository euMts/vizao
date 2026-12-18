import { z } from "zod";
import { reflowText } from "../geometry/text-layout";
import { isShapeId, shapes, shapeSides, type ShapeId } from "./shapes";
import { shapeUnitPoint } from "./shape-perimeter";
import { inputLimits } from "../../../lib/input-limits";

export const idSchema = z.string().min(inputLimits.id.minLength).max(inputLimits.id.maxLength).regex(/^[a-zA-Z0-9_-]+$/);
export const colorSchema = z.string().regex(inputLimits.color.pattern);
const coordinate = z.number().min(inputLimits.coordinate.min).max(inputLimits.coordinate.max);
const dimension = z.number().gt(inputLimits.dimension.minExclusive).max(inputLimits.dimension.max);
export const pointSchema = z.strictObject({ x: coordinate, y: coordinate });
export const sizeSchema = z.strictObject({
  width: dimension,
  height: dimension,
});
export const viewportSchema = z.strictObject({
  x: coordinate,
  y: coordinate,
  zoom: z.number().min(inputLimits.zoom.min).max(inputLimits.zoom.max),
});
const perimeterFields = {
  side: z.enum(shapeSides),
  offset: z.number().min(inputLimits.portOffset.min).max(inputLimits.portOffset.max),
};
export const portSchema = z.strictObject({
  id: idSchema,
  ...perimeterFields,
});
const nodeDataSchema = z.strictObject({
  label: z.string().max(inputLimits.cardTitle.maxLength),
  metadata: z.record(z.string(), z.json()),
});
const opacity = z.number().min(inputLimits.opacity.min).max(inputLimits.opacity.max);
const strokeWidth = z.number().gt(inputLimits.strokeWidth.minExclusive).max(inputLimits.strokeWidth.max);
export const horizontalAlignments = ["left", "center", "right"] as const;
export const verticalAlignments = ["top", "center", "bottom"] as const;
export const lineStyles = ["solid", "dashed"] as const;
export const textSizingModes = ["auto", "manual"] as const;
export const textLayoutSchema = z.strictObject({
  width: z.enum(textSizingModes),
  height: z.enum(textSizingModes),
});

export const nodeStyleSchema = z.strictObject({
  fill: colorSchema.optional(),
  fillOpacity: opacity.optional(),
  border: colorSchema.optional(),
  borderOpacity: opacity.optional(),
  borderWidth: strokeWidth.optional(),
  textColor: colorSchema.optional(),
  fontSize: z.number().min(inputLimits.fontSize.min).max(inputLimits.fontSize.max).optional(),
  horizontalAlign: z.enum(horizontalAlignments).optional(),
  verticalAlign: z.enum(verticalAlignments).optional(),
});
export const unknownShapeMessage = "This diagram uses a shape unavailable in this version of Vizao.";

export function isUnknownShapeError(error: unknown) {
  return error instanceof z.ZodError && error.issues.some((issue) => issue.message === unknownShapeMessage);
}

export const nodeSchema = z.strictObject({
  id: idSchema,
  type: z.custom<ShapeId>((value) => typeof value === "string" && isShapeId(value), unknownShapeMessage),
  position: pointSchema,
  size: sizeSchema,
  rotation: z.number().min(inputLimits.rotation.min).max(inputLimits.rotation.max).optional(),
  groupId: idSchema.optional(),
  parentId: idSchema.optional(),
  compactTitle: z.literal(true).optional(),
  locked: z.literal(true).optional(),
  hidden: z.literal(true).optional(),
  data: nodeDataSchema,
  ports: z.array(portSchema),
  style: nodeStyleSchema,
  textLayout: textLayoutSchema.optional(),
}).superRefine((node, context) => {
  const shape = shapes[node.type];
  if (node.compactTitle && !shape.capabilities.container) {
    context.addIssue({ code: "custom", path: ["compactTitle"], message: "Only containers support compact titles." });
  }
  if (node.textLayout && !shape.capabilities.contentSizing) {
    context.addIssue({ code: "custom", path: ["textLayout"], message: "This shape does not support content sizing." });
  }
  if (shape.renderer !== "icon" || shape.legacyGeometricNode) return;
  const { fill, fillOpacity, border, borderOpacity, borderWidth, verticalAlign } = node.style;
  if ([fill, fillOpacity, border, borderOpacity, borderWidth, verticalAlign].some((value) => value !== undefined)) {
    context.addIssue({ code: "custom", path: ["style"], message: "This shape only supports label formatting." });
  }
  const { minSize } = shape.capabilities;
  if (node.size.width < minSize.width || node.size.height < minSize.height) {
    context.addIssue({ code: "custom", path: ["size"], message: "The card is below its minimum size." });
  }
});
export const attachedEndpointSchema = z.union([
  z.strictObject({ kind: z.literal("attached"), nodeId: idSchema, portId: idSchema }),
  z.strictObject({ kind: z.literal("attached"), nodeId: idSchema, ...perimeterFields }),
]);
const endpointSchema = z.union([
  attachedEndpointSchema,
  z.strictObject({ kind: z.literal("free"), point: pointSchema }),
  z.strictObject({ nodeId: idSchema, portId: idSchema }).transform((endpoint) => ({ kind: "attached" as const, ...endpoint })),
]);
export const routeSchema = z.union([
  z.strictObject({ mode: z.literal("auto"), kind: z.enum(["straight", "orthogonal", "curved"]) }),
  z.strictObject({
    mode: z.literal("manual"),
    kind: z.enum(["orthogonal", "polyline"]),
    waypoints: z.array(pointSchema),
  }),
  z.strictObject({ mode: z.literal("manual"), kind: z.literal("curved"), control: pointSchema }),
]);
export const DEFAULT_EDGE_STROKE_WIDTH = 1.5;
export const DEFAULT_EDGE_STROKE = "#496159";
export const edgeStyleSchema = z.strictObject({
  stroke: colorSchema.optional(),
  strokeWidth: strokeWidth.optional(),
  lineStyle: z.enum(lineStyles).optional(),
  arrowEnd: z.boolean().optional(),
});
export const edgeSchema = z.strictObject({
  id: idSchema,
  source: endpointSchema,
  target: endpointSchema,
  route: routeSchema,
  routingReversed: z.literal(true).optional(),
  avoidObstacles: z.literal(true).optional(),
  branch: z.strictObject({
    edgeId: idSchema,
    offset: z.number().min(inputLimits.branchOffset.min).max(inputLimits.branchOffset.max),
  }).optional(),
  style: edgeStyleSchema,
  data: z.strictObject({
    label: z.string().max(inputLimits.connectionLabel.maxLength).optional(),
    metadata: z.record(z.string(), z.json()).optional(),
  }).optional(),
});
export const diagramSchema = z.strictObject({
  id: idSchema,
  schemaVersion: z.union([z.literal(1), z.literal(2)]).transform(() => 2 as const),
  revision: z.number().int().min(inputLimits.revision.min).max(inputLimits.revision.max),
  name: z.string().min(inputLimits.diagramName.minLength).max(inputLimits.diagramName.maxLength),
  nodes: z.array(nodeSchema),
  nodeOrder: z.array(idSchema).optional(),
  edges: z.array(edgeSchema),
  viewport: viewportSchema,
}).superRefine((diagram, context) => {
  const ids = new Set<string>();
  const nodesById = new Map<string, DiagramNode>();
  const membersByGroup = new Map<string, number>();
  diagram.nodes.forEach((node, index) => {
    if (ids.has(node.id)) context.addIssue({ code: "custom", path: ["nodes", index, "id"], message: "Duplicate diagram element ID." });
    ids.add(node.id);
    if (node.groupId) membersByGroup.set(node.groupId, (membersByGroup.get(node.groupId) ?? 0) + 1);
    const ports = new Set<string>();
    node.ports.forEach((port, portIndex) => {
      if (ports.has(port.id)) context.addIssue({ code: "custom", path: ["nodes", index, "ports", portIndex, "id"], message: "Duplicate port ID." });
      ports.add(port.id);
    });
    nodesById.set(node.id, node);
  });
  if ([...membersByGroup.values()].some((count) => count < 2)) {
    context.addIssue({ code: "custom", path: ["nodes"], message: "A group needs at least two cards." });
  }
  diagram.nodes.forEach((node, index) => {
    if (!node.parentId) return;
    const seen = new Set([node.id]);
    let current: string | undefined = node.parentId;
    while (current) {
      if (seen.has(current)) {
        context.addIssue({ code: "custom", path: ["nodes", index, "parentId"], message: "Containers cannot contain themselves." });
        return;
      }
      const parent = nodesById.get(current);
      if (!parent || !shapes[parent.type].capabilities.container) {
        context.addIssue({ code: "custom", path: ["nodes", index, "parentId"], message: "A card can only belong to a container." });
        return;
      }
      seen.add(current);
      current = parent.parentId;
    }
  });
  if (diagram.nodeOrder && (diagram.nodeOrder.length !== nodesById.size ||
      new Set(diagram.nodeOrder).size !== nodesById.size ||
      diagram.nodeOrder.some((id) => !nodesById.has(id)))) {
    context.addIssue({ code: "custom", path: ["nodeOrder"], message: "Layer order must contain every card exactly once." });
  }
  diagram.edges.forEach((edge, index) => {
    if (ids.has(edge.id)) context.addIssue({ code: "custom", path: ["edges", index, "id"], message: "Duplicate diagram element ID." });
    ids.add(edge.id);
    for (const side of ["source", "target"] as const) {
      const endpoint = edge[side];
      if (endpoint.kind === "attached" && !attachmentLocation(endpoint, nodesById.get(endpoint.nodeId))) {
        context.addIssue({ code: "custom", path: ["edges", index, side], message: "Unknown node or port." });
      }
    }
    if (sameAnchor(edge.source, edge.target, edge.source.kind === "attached" ? nodesById.get(edge.source.nodeId) : undefined)) {
      context.addIssue({ code: "custom", path: ["edges", index, "target"], message: "Choose two different connection points." });
    }
  });
  const edgesById = new Map(diagram.edges.map((edge) => [edge.id, edge]));
  const checked = new Set<string>();
  diagram.edges.forEach((edge, index) => {
    const chain = new Set<string>();
    let current: DiagramEdge | undefined = edge;
    while (current?.branch && !checked.has(current.id)) {
      const parent: DiagramEdge | undefined = edgesById.get(current.branch.edgeId);
      if (!parent || chain.has(current.id) || (current.routingReversed ? current.target : current.source).kind !== "free") {
        context.addIssue({ code: "custom", path: ["edges", index, "branch"], message: "Invalid branch connection reference." });
        break;
      }
      chain.add(current.id);
      current = parent;
    }
    for (const id of chain) checked.add(id);
  });
});

export type Point = z.infer<typeof pointSchema>;
export type Size = z.infer<typeof sizeSchema>;
export type Port = z.infer<typeof portSchema>;
export type PerimeterLocation = Pick<Port, "side" | "offset">;
export type DiagramNode = z.infer<typeof nodeSchema>;
export type DiagramEdge = z.infer<typeof edgeSchema>;
export type EdgeEndpoint = DiagramEdge["source"];
export type AttachedEndpoint = z.infer<typeof attachedEndpointSchema>;
export type EdgeSide = "source" | "target";
export type Diagram = z.infer<typeof diagramSchema>;

export function attachmentLocation(endpoint: AttachedEndpoint, node: DiagramNode | undefined): PerimeterLocation | undefined {
  if (!node || node.id !== endpoint.nodeId || !shapes[node.type].capabilities.connect) return;
  return "portId" in endpoint ? node.ports.find(({ id }) => id === endpoint.portId) : endpoint;
}

export function sameAnchor(a: EdgeEndpoint, b: EdgeEndpoint, node: DiagramNode | undefined): boolean {
  if (a.kind !== "attached" || b.kind !== "attached" || a.nodeId !== b.nodeId) return false;
  const first = attachmentLocation(a, node);
  const second = attachmentLocation(b, node);
  if (!node || !first || !second) return false;
  const p = shapeUnitPoint(node.type, first);
  const q = shapeUnitPoint(node.type, second);
  return Math.abs(p.x - q.x) <= 1e-12 && Math.abs(p.y - q.y) <= 1e-12;
}

export function createDiagram(id: string): Diagram {
  return { id, schemaVersion: 2, revision: 0, name: "Untitled diagram", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
}

export function createShape(type: ShapeId, id: string, position: Point): DiagramNode {
  if (!isShapeId(type)) throw new Error(unknownShapeMessage);
  const shape = shapes[type];
  const node: DiagramNode = {
    id, type, position, size: { ...shape.size },
    data: { label: shape.defaultLabel ?? "", metadata: {} },
    ports: shape.ports.map((port) => ({ ...port })),
    style: {},
    ...(shape.capabilities.contentSizing ? { textLayout: { width: "auto" as const, height: "auto" as const } } : {}),
  };
  return reflowText(node);
}

export function createRectangle(id: string, position: Point): DiagramNode {
  return createShape("rectangle", id, position);
}
