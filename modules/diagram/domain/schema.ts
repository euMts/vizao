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
export const portSchema = z.strictObject({
  id: idSchema,
  side: z.enum(["top", "right", "bottom", "left"]),
  offset: z.number().min(inputLimits.portOffset.min).max(inputLimits.portOffset.max),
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
export const attachedEndpointSchema = z.strictObject({ kind: z.literal("attached"), nodeId: idSchema, portId: idSchema });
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
  const portsByNode = new Map<string, Set<string>>();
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
    portsByNode.set(node.id, ports);
  });
  if ([...membersByGroup.values()].some((count) => count < 2)) {
    context.addIssue({ code: "custom", path: ["nodes"], message: "A group needs at least two cards." });
  }
  diagram.edges.forEach((edge, index) => {
    if (ids.has(edge.id)) context.addIssue({ code: "custom", path: ["edges", index, "id"], message: "Duplicate diagram element ID." });
    ids.add(edge.id);
    for (const side of ["source", "target"] as const) {
      const endpoint = edge[side];
      if (endpoint.kind === "attached" && !portsByNode.get(endpoint.nodeId)?.has(endpoint.portId)) {
        context.addIssue({ code: "custom", path: ["edges", index, side], message: "Unknown node or port." });
      }
    }
    if (sameAnchor(edge.source, edge.target)) {
      context.addIssue({ code: "custom", path: ["edges", index, "target"], message: "Choose two different ports." });
    }
  });
});

export type Point = z.infer<typeof pointSchema>;
export type Size = z.infer<typeof sizeSchema>;
export type Port = z.infer<typeof portSchema>;
export type DiagramNode = z.infer<typeof nodeSchema>;
export type DiagramEdge = z.infer<typeof edgeSchema>;
export type EdgeEndpoint = DiagramEdge["source"];
export type AttachedEndpoint = z.infer<typeof attachedEndpointSchema>;
export type EdgeSide = "source" | "target";
export type Diagram = z.infer<typeof diagramSchema>;

export function sameAnchor(a: EdgeEndpoint, b: EdgeEndpoint): boolean {
  return a.kind === "attached" && b.kind === "attached" && a.nodeId === b.nodeId && a.portId === b.portId;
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
