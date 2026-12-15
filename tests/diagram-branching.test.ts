import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram } from "@/modules/diagram/domain/commands";
import { createDiagram, createRectangle, diagramSchema, type DiagramEdge, type DiagramNode, type Point } from "@/modules/diagram/domain/schema";
import { connectionDropCommand, resolveConnectionDrag } from "@/modules/diagram/editor/connection-drag";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { analyzeDiagram } from "@/modules/diagram/geometry/analysis";
import { pickBranchReference } from "@/modules/diagram/geometry/branch-routes";
import { getEdgeSegments, reverseEdge } from "@/modules/diagram/geometry/routes";

const free = (point: Point) => ({ kind: "free" as const, point });
const route = { mode: "auto", kind: "orthogonal" } as const;
const parent: DiagramEdge = {
  id: "parent", source: free({ x: 0, y: 0 }), target: free({ x: 100, y: 0 }), route, style: {},
};
const nodes = new Map<string, DiagramNode>();
const parentSegments = getEdgeSegments(parent, nodes);
const edges = new Map([[parent.id, parent]]);
const branch: DiagramEdge = {
  ...parent, id: "branch", target: parent.source, branch: { edgeId: parent.id, offset: 0.5 },
};
const draft = { kind: "create", edge: branch, side: "target" } as const;

function preview(point: Point) {
  return resolveConnectionDrag(draft, nodes, point, 28, 12, edges);
}

test("branches perpendicular to the parent with one turn before the midpoint and two after", () => {
  const before = preview({ x: 40, y: 60 });
  assert.deepEqual(before.segments, [
    { start: { x: 20, y: 0 }, end: { x: 20, y: 60 } },
    { start: { x: 20, y: 60 }, end: { x: 40, y: 60 } },
  ]);
  const after = preview({ x: 70, y: 60 });
  assert.deepEqual(after.segments, [
    { start: { x: 30, y: 0 }, end: { x: 30, y: 40 } },
    { start: { x: 30, y: 40 }, end: { x: 70, y: 40 } },
    { start: { x: 70, y: 40 }, end: { x: 70, y: 60 } },
  ]);
  assert.equal(preview({ x: 50, y: 60 }).segments?.length, 2);
  const justBefore = preview({ x: 49.99, y: 60 });
  const justAfter = preview({ x: 50.01, y: 60 });
  assert.equal(justBefore.segments?.length, 2);
  assert.equal(justAfter.segments?.length, 3);
  assert(Math.abs((justBefore.segments?.[0].start.x ?? 0) - (justAfter.segments?.[0].start.x ?? 0)) < 0.02);
  assert(Math.abs((justAfter.segments?.[2].start.y ?? 0) - 60) < 0.02);
  assert.deepEqual(preview({ x: 49.99, y: 60 }), justBefore);
});

test("uses the clicked segment's midpoint and applies the same rule in a rotated routing direction", () => {
  const bent: DiagramEdge = {
    ...parent, target: free({ x: 100, y: 60 }),
    route: { kind: "orthogonal", mode: "manual", waypoints: [{ x: 100, y: 0 }] },
  };
  const segments = getEdgeSegments(bent, nodes);
  const picked = pickBranchReference(bent, segments, { x: 102, y: 10 }, 8);
  assert.deepEqual(picked, { edgeId: parent.id, offset: 130 / 160 });
  assert.deepEqual(pickBranchReference(reverseEdge(bent), getEdgeSegments(reverseEdge(bent), nodes), { x: 102, y: 10 }, 8), picked);

  const rotate = ({ x, y }: Point) => ({ x: -y || 0, y: x });
  const vertical = { ...parent, target: free(rotate({ x: 100, y: 0 })) };
  for (const target of [{ x: 40, y: 60 }, { x: 70, y: 60 }]) {
    const segments = getEdgeSegments({ ...branch, target: free(rotate(target)) }, nodes, new Map([[vertical.id, vertical]]));
    assert.deepEqual(segments, preview(target).segments?.map(({ start, end }) => ({ start: rotate(start), end: rotate(end) })));
    assert.deepEqual(getEdgeSegments({ ...branch, target: free(target) }, nodes, new Map([[parent.id, reverseEdge(parent)]])),
      preview(target).segments);
  }
});

test("keeps the same two turns when the branch snaps to a compatible card border", () => {
  const card = { ...createRectangle("destination", { x: 50, y: 60 }), size: { width: 40, height: 30 } };
  const lookup = new Map([[card.id, card]]);
  const snapped = resolveConnectionDrag(draft, lookup, { x: 70, y: 57 }, 28, 12, edges);
  assert.deepEqual(snapped.snapped, { kind: "attached", nodeId: card.id, portId: "top" });
  assert.deepEqual(snapped.segments, preview({ x: 70, y: 60 }).segments);
  const command = connectionDropCommand(branch, snapped);
  assert(command);
  const result = editDiagram({ ...createDiagram("branching"), nodes: [card], edges: [parent] }, command);
  if (!result.ok) assert.fail(result.message);
  assert.deepEqual(getEdgeSegments(result.diagram.edges[1], lookup, edges), snapped.segments);
});

test("commits the preview without altering the parent and removes the dependent branch with the parent", () => {
  const before = { ...createDiagram("branching"), edges: [parent] };
  const store = createEditorStore(before, () => {});
  const after = preview({ x: 70, y: 60 });
  const command = connectionDropCommand(branch, after);
  assert(command);
  store.getState().dispatch(command);
  const saved = diagramSchema.parse(store.getState().diagram);
  assert.deepEqual(saved.edges[0], parent);
  assert.deepEqual(getEdgeSegments(saved.edges[0], nodes), parentSegments);
  assert.deepEqual(getEdgeSegments(saved.edges[1], nodes, edges), after.segments);
  assert.deepEqual(analyzeDiagram(saved), []);
  store.getState().undo();
  assert.deepEqual(store.getState().diagram.edges, [parent]);
  store.getState().redo();
  assert.deepEqual(store.getState().diagram.edges, saved.edges);
  const deleted = editDiagram(saved, { type: "removeElements", nodeIds: [], edgeIds: [parent.id] });
  if (!deleted.ok) assert.fail(deleted.message);
  assert.deepEqual(deleted.diagram.edges, []);
});

test("uses obstacle detours while keeping a perpendicular departure", () => {
  const obstacle = { ...createRectangle("obstacle", { x: 24, y: 15 }), size: { width: 20, height: 20 } };
  const next = { ...branch, target: free({ x: 70, y: 60 }) };
  const segments = getEdgeSegments(next, new Map([[obstacle.id, obstacle]]), edges);
  assert.deepEqual(segments[0].start, { x: 30, y: 0 });
  assert.equal(segments[0].end.x, 30);
  assert(segments[0].end.y > 0);
  assert.deepEqual(segments.at(-1)?.end, { x: 70, y: 60 });
  assert(!analyzeDiagram({ ...createDiagram("branching"), nodes: [obstacle], edges: [parent, next] })
    .some(({ kind }) => kind === "edge-node-intersection" || kind === "edge-overlap"));
});
