import { z } from "zod";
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
  side: z.enum(["top", "right", "bottom", "left"]),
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
export const defaultRectangleStyle = {
  fill: "#ffffff", fillOpacity: 100, border: "#000000", borderOpacity: 100, borderWidth: 1,
  textColor: "#233228", fontSize: 14, horizontalAlign: "center", verticalAlign: "center",
} as const;
export const nodeSchema = z.strictObject({
  id: idSchema,
  type: z.literal("rectangle"),
  position: pointSchema,
  size: sizeSchema,
  rotation: z.number().min(inputLimits.rotation.min).max(inputLimits.rotation.max).optional(),
  groupId: idSchema.optional(),
  data: nodeDataSchema,
  ports: z.array(portSchema),
  style: nodeStyleSchema,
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
  if (!node || node.id !== endpoint.nodeId) return;
  return "portId" in endpoint ? node.ports.find(({ id }) => id === endpoint.portId) : endpoint;
}

export function rectangleUnitPoint({ side, offset }: PerimeterLocation): Point {
  return { top: { x: offset, y: 0 }, right: { x: 1, y: offset }, bottom: { x: offset, y: 1 }, left: { x: 0, y: offset } }[side];
}

export function sameAnchor(a: EdgeEndpoint, b: EdgeEndpoint, node: DiagramNode | undefined): boolean {
  if (a.kind !== "attached" || b.kind !== "attached" || a.nodeId !== b.nodeId) return false;
  const first = attachmentLocation(a, node);
  const second = attachmentLocation(b, node);
  if (!first || !second) return false;
  const p = rectangleUnitPoint(first);
  const q = rectangleUnitPoint(second);
  return p.x === q.x && p.y === q.y;
}

export function createDiagram(id: string): Diagram {
  return { id, schemaVersion: 2, revision: 0, name: "Untitled diagram", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
}

export function createRectangle(id: string, position: Point): DiagramNode {
  return {
    id, type: "rectangle", position, size: { width: 160, height: 80 },
    data: { label: "Rectangle", metadata: {} },
    ports: (["top", "right", "bottom", "left"] as const).map((side) => ({ id: side, side, offset: 0.5 })),
    style: {},
  };
}
