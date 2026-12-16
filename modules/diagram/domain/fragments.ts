import { z } from "zod";
import { inputLimits } from "../../../lib/input-limits";
import { clearSmallGroups, expandGroups } from "./groups";
import { descendantsOf } from "./membership";
import { getNodeOrder } from "./node-order";
import { attachmentLocation, edgeSchema, isUnknownShapeError, nodeSchema, type Diagram, type EdgeEndpoint, type Point } from "./schema";

const fragmentFormat = "vizao/1";
const fragmentSchema = z.strictObject({
  format: z.literal([fragmentFormat, "duckagram/1"]),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
});
export type DiagramFragment = Pick<z.infer<typeof fragmentSchema>, "nodes" | "edges">;

export function getFragment(diagram: Diagram, selection: ReadonlySet<string>, options?: { descendants?: boolean }): DiagramFragment {
  const selected = expandGroups(diagram.nodes, selection);
  if (options?.descendants) {
    for (const node of descendantsOf(diagram.nodes, selected)) selected.add(node.id);
  }
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  return {
    nodes: getNodeOrder(diagram).filter((id) => selected.has(id)).map((id) => nodes.get(id)!),
    edges: diagram.edges.filter(({ id, source, target }) =>
      selected.has(id) || (source.kind === "attached" && target.kind === "attached" &&
        selected.has(source.nodeId) && selected.has(target.nodeId))),
  };
}

export function serializeFragment({ nodes, edges }: DiagramFragment): string {
  return JSON.stringify({ format: fragmentFormat, nodes, edges });
}

export function parseFragment(text: string, onUnknownShape?: () => void): DiagramFragment | undefined {
  const { maxBytes } = inputLimits.diagramClipboard;
  if (!text || text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) return;
  try {
    const parsed = fragmentSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      if (isUnknownShapeError(parsed.error)) onUnknownShape?.();
      return;
    }
    const { nodes, edges } = parsed.data;
    const ids = [...nodes, ...edges].map(({ id }) => id);
    if (new Set(ids).size !== ids.length) return;
    return { nodes, edges };
  } catch {
    return;
  }
}

export function cloneFragment(fragment: DiagramFragment, diagram: Diagram, createId: () => string): DiagramFragment {
  const nodeIds = new Map(fragment.nodes.map(({ id }) => [id, createId()]));
  const groupIds = new Map<string, string>();
  const nodes = clearSmallGroups(fragment.nodes.map((node) => {
    if (node.groupId && !groupIds.has(node.groupId)) groupIds.set(node.groupId, createId());
    const { parentId, ...rest } = node;
    const nextParent = parentId && nodeIds.has(parentId) ? nodeIds.get(parentId) : undefined;
    return {
      ...rest,
      id: nodeIds.get(node.id)!,
      groupId: node.groupId ? groupIds.get(node.groupId) : undefined,
      ...(nextParent ? { parentId: nextParent } : {}),
    };
  }));
  const nodesById = new Map([...diagram.nodes, ...nodes].map((node) => [node.id, node]));
  const endpoint = (ref: EdgeEndpoint): EdgeEndpoint =>
    ref.kind === "attached" ? { ...ref, nodeId: nodeIds.get(ref.nodeId) ?? ref.nodeId } : ref;
  const valid = (ref: EdgeEndpoint) => ref.kind === "free" || attachmentLocation(ref, nodesById.get(ref.nodeId));
  const eligible = fragment.edges.flatMap((edge) => {
    const source = endpoint(edge.source);
    const target = endpoint(edge.target);
    if (!valid(source) || !valid(target)) return [];
    return [{ ...edge, source, target }];
  });
  const edgeIds = new Map(eligible.map(({ id }) => [id, createId()]));
  const existingEdges = new Set(diagram.edges.map(({ id }) => id));
  const edges = eligible.map(({ id, branch, ...edge }) => {
    const parentId = branch && (edgeIds.get(branch.edgeId) ?? (existingEdges.has(branch.edgeId) ? branch.edgeId : undefined));
    return { ...edge, id: edgeIds.get(id)!, ...(branch && parentId ? { branch: { ...branch, edgeId: parentId } } : {}) };
  });
  return { nodes, edges };
}

export function translateFragment(fragment: DiagramFragment, { x, y }: Point): DiagramFragment {
  const translate = (point: Point) => ({ x: point.x + x, y: point.y + y });
  const endpoint = (ref: EdgeEndpoint): EdgeEndpoint =>
    ref.kind === "free" ? { ...ref, point: translate(ref.point) } : ref;
  return {
    nodes: fragment.nodes.map((node) => ({ ...node, position: translate(node.position) })),
    edges: fragment.edges.map((edge) => ({
      ...edge,
      source: endpoint(edge.source),
      target: endpoint(edge.target),
      route: edge.route.mode === "auto" ? edge.route : edge.route.kind === "curved"
        ? { ...edge.route, control: translate(edge.route.control) }
        : { ...edge.route, waypoints: edge.route.waypoints.map(translate) },
    })),
  };
}
