import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram } from "@/modules/diagram/domain/commands";
import { cloneFragment, translateFragment } from "@/modules/diagram/domain/fragments";
import { createDiagram, createRectangle, diagramSchema, type DiagramEdge, type EdgeEndpoint } from "@/modules/diagram/domain/schema";
import { analyzeDiagram } from "@/modules/diagram/geometry/analysis";
import { intersectSegments } from "@/modules/diagram/geometry/primitives";
import { editRoute, routeGrips } from "@/modules/diagram/geometry/route-editing";
import { getEdgeLength, getEdgeSegments, reanchorEdge, resolveEndpoint } from "@/modules/diagram/geometry/routes";

const nodeA = createRectangle("a", { x: 0, y: 0 });
const nodeB = createRectangle("b", { x: 400, y: 0 });
const nodes = new Map([[nodeA.id, nodeA], [nodeB.id, nodeB]]);
const original: DiagramEdge = {
  id: "wire", source: { kind: "attached", nodeId: "a", portId: "right" },
  target: { kind: "attached", nodeId: "b", portId: "left" },
  route: { mode: "auto", kind: "straight" },
  style: { stroke: "#123fed", strokeWidth: 3, arrowEnd: true },
  data: { label: "Dependency", metadata: { priority: 2 } },
};
const diagram = { ...createDiagram("drawing"), nodes: [nodeA, nodeB], edges: [original] };
const free = (x: number, y: number): EdgeEndpoint => ({ kind: "free", point: { x, y } });

test("loads v1 attached endpoints into the v2 model and preserves edge identity", () => {
  const legacy = { ...original, source: { nodeId: "a", portId: "right" }, target: { nodeId: "b", portId: "left" } };
  const loaded = diagramSchema.parse({ ...diagram, schemaVersion: 1, edges: [legacy] });
  assert.equal(loaded.schemaVersion, 2);
  assert.deepEqual(loaded.edges[0], original);
});

test("reconnects either endpoint without changing the other endpoint, style, data, or ID", () => {
  const disconnected = editDiagram(diagram, { type: "reconnectEdge", id: "wire", side: "source", endpoint: free(20, 210) });
  if (!disconnected.ok) assert.fail(disconnected.message);
  assert.deepEqual(disconnected.diagram.edges[0], { ...original, source: free(20, 210) });
  const reattached = editDiagram(disconnected.diagram, {
    type: "reconnectEdge", id: "wire", side: "target", endpoint: { kind: "attached", nodeId: "b", portId: "bottom" },
  });
  if (!reattached.ok) assert.fail(reattached.message);
  assert.deepEqual(reattached.diagram.edges[0].target, { kind: "attached", nodeId: "b", portId: "bottom" });
  assert.equal(editDiagram(diagram, { type: "reconnectEdge", id: "wire", side: "source", endpoint: original.target }).ok, false);
});

for (const side of ["source", "target"] as const) {
  test(`reconnecting the ${side} removes the old approach and keeps the edited orthogonal bend`, () => {
    const adjusted = { ...nodeA, ports: [...nodeA.ports, { id: "lower-right", side: "right" as const, offset: 0.75 }] };
    const fixed = free(360, 150);
    const endpoint = { kind: "attached", nodeId: "a", portId: "lower-right" } as const;
    const kept = { x: 240, y: 150 };
    const waypoints = [{ x: 160, y: 40 }, { x: 240, y: 40 }, kept];
    const edge: DiagramEdge = {
      ...original,
      source: side === "source" ? original.source : fixed,
      target: side === "target" ? original.source : fixed,
      route: { mode: "manual", kind: "orthogonal", waypoints: side === "source" ? waypoints : [...waypoints].reverse() },
    };
    const before = { ...diagram, nodes: [adjusted], edges: [edge] };
    const lookup = new Map([[adjusted.id, adjusted]]);
    const preview = reanchorEdge(edge, side, endpoint, lookup);
    const result = editDiagram(before, { type: "reconnectEdge", id: edge.id, side, endpoint });
    if (!result.ok) assert.fail(result.message);
    const saved = diagramSchema.parse(result.diagram).edges[0];
    assert.deepEqual(saved, preview);
    assert.deepEqual(saved.route, { mode: "manual", kind: "orthogonal", waypoints: [kept] });
    assert.equal(getEdgeLength(saved, lookup), 290);

    const moved = editDiagram(result.diagram, { type: "moveNodes", positions: [{ id: adjusted.id, position: { x: 15, y: 20 } }] });
    if (!moved.ok) assert.fail(moved.message);
    const resized = editDiagram(moved.diagram, { type: "resizeNode", id: adjusted.id, size: { width: 180, height: 100 } });
    if (!resized.ok) assert.fail(resized.message);
    const updated = resized.diagram.edges[0];
    const segments = getEdgeSegments(updated, new Map(resized.diagram.nodes.map((node) => [node.id, node])));
    assert.deepEqual(side === "source" ? segments[0].start : segments.at(-1)?.end, { x: 195, y: 95 });
    assert.deepEqual(updated.route, saved.route);
    for (const [index, segment] of segments.entries()) {
      if (index) assert.deepEqual(segment.start, segments[index - 1].end);
      assert(segment.start.x === segment.end.x || segment.start.y === segment.end.y);
      for (const [earlier, previous] of segments.slice(0, index).entries()) {
        const intersection = intersectSegments(previous, segment);
        assert.equal(intersection?.kind, earlier === index - 1 ? "touch" : undefined);
      }
    }
  });
}

test("reconnecting to a different side detours around the card without preserving the old port as a waypoint", () => {
  const edge: DiagramEdge = {
    ...original,
    target: free(360, 40),
    route: { mode: "manual", kind: "polyline", waypoints: [{ x: 160, y: 40 }, { x: 260, y: 110 }] },
  };
  const endpoint = { kind: "attached", nodeId: "a", portId: "left" } as const;
  const result = editDiagram({ ...diagram, edges: [edge] }, { type: "reconnectEdge", id: edge.id, side: "source", endpoint });
  if (!result.ok) assert.fail(result.message);
  const saved = result.diagram.edges[0];
  assert.deepEqual(saved.route, { mode: "manual", kind: "polyline", waypoints: [{ x: 260, y: 110 }] });
  const segments = getEdgeSegments(saved, nodes);
  assert.deepEqual(segments[0].start, { x: 0, y: 40 });
  assert(segments[0].end.x < 0);
  assert(!analyzeDiagram(result.diagram).some((item) => item.kind === "edge-node-intersection"));
});

test("reroutes an automatic orthogonal connection between ports on the same rotated card", () => {
  const card = { ...nodeA, rotation: 90 };
  const lookup = new Map([[card.id, card]]);
  const target = { kind: "attached", nodeId: card.id, portId: "bottom" } as const;
  const endpoint = { kind: "attached", nodeId: card.id, portId: "top" } as const;
  const edge: DiagramEdge = { ...original, target, route: { mode: "auto", kind: "orthogonal" } };
  const before = { ...diagram, nodes: [card], edges: [edge] };
  const result = editDiagram(before, { type: "reconnectEdge", id: edge.id, side: "source", endpoint });
  if (!result.ok) assert.fail(result.message);
  const saved = result.diagram.edges[0];
  const segments = getEdgeSegments(saved, lookup);
  assert.deepEqual(saved, reanchorEdge(edge, "source", endpoint, lookup));
  assert.deepEqual(segments[0].start, resolveEndpoint(endpoint, lookup)?.point);
  assert.deepEqual(segments.at(-1)?.end, resolveEndpoint(target, lookup)?.point);
  assert(segments.every(({ start, end }) => start.x === end.x || start.y === end.y));
  assert(!analyzeDiagram(result.diagram).some((item) => item.kind === "edge-node-intersection"));
});

test("all endpoint combinations resolve and free points move when copied", () => {
  for (const source of [original.source, free(100, 100)]) {
    for (const target of [original.target, free(380, 160)]) {
      const edge = { ...original, source, target };
      const segments = getEdgeSegments(edge, nodes);
      assert.deepEqual(segments[0].start, resolveEndpoint(source, nodes)?.point);
      assert.deepEqual(segments.at(-1)?.end, resolveEndpoint(target, nodes)?.point);
    }
  }
  const line = { ...original, source: free(10, 15), target: free(20, 40) };
  const copies = translateFragment(cloneFragment({ nodes: [], edges: [line] }, diagram, () => "copy"), { x: 5, y: 12 });
  assert.deepEqual(copies.edges[0].source, free(15, 27));
  assert.deepEqual(copies.edges[0].target, free(25, 52));
});

test("virtual grips create a polyline only when dragged, and persisted grips can move", () => {
  const from = { x: 160, y: 40 };
  const to = { x: 400, y: 40 };
  const segments = getEdgeSegments(original, nodes);
  const [grip] = routeGrips(original, segments, from, to);
  assert.equal(grip.kind, "segment");
  assert.deepEqual(original.route, { mode: "auto", kind: "straight" });
  const first = { x: 280, y: 130 };
  const route = editRoute(original, segments, from, to, grip, first);
  assert.deepEqual(route, { mode: "manual", kind: "polyline", waypoints: [first] });
  const next = { ...original, route };
  const nextSegments = getEdgeSegments(next, nodes);
  const waypoint = routeGrips(next, nextSegments, from, to).find(({ kind }) => kind === "waypoint");
  assert(waypoint);
  assert.deepEqual(editRoute(next, nextSegments, from, to, waypoint, { x: 290, y: 140 }), {
    mode: "manual", kind: "polyline", waypoints: [{ x: 290, y: 140 }],
  });
});

test("parallel segment dragging preserves orthogonality and both endpoints", () => {
  const edge: DiagramEdge = { ...original, source: free(0, 0), target: free(200, 100), route: { mode: "manual", kind: "orthogonal", waypoints: [{ x: 80, y: 0 }, { x: 80, y: 100 }] } };
  const from = { x: 0, y: 0 };
  const to = { x: 200, y: 100 };
  const segments = getEdgeSegments(edge, nodes);
  const grip = routeGrips(edge, segments, from, to).find((grip) => grip.kind === "segment" && grip.index === 1);
  assert(grip);
  const route = editRoute(edge, segments, from, to, grip, { x: 130, y: 64 });
  const edited = getEdgeSegments({ ...edge, route }, nodes);
  assert.deepEqual(edited[0].start, from);
  assert.deepEqual(edited.at(-1)?.end, to);
  assert(edited.every(({ start, end }) => start.x === end.x || start.y === end.y));
  assert(edited.some(({ start, end }) => start.x === 130 && end.x === 130));
});

test("curvature grip drags the visible midpoint and shares the sampled geometry", () => {
  const edge: DiagramEdge = { ...original, source: free(0, 0), target: free(200, 0), route: { mode: "auto", kind: "curved" } };
  const from = { x: 0, y: 0 };
  const to = { x: 200, y: 0 };
  const segments = getEdgeSegments(edge, nodes);
  const [grip] = routeGrips(edge, segments, from, to);
  assert.equal(grip.kind, "curve");
  const route = editRoute(edge, segments, from, to, grip, { x: 100, y: 70 });
  const edited = getEdgeSegments({ ...edge, route }, nodes);
  assert.deepEqual(edited[0].start, from);
  assert.deepEqual(edited.at(-1)?.end, to);
  assert(edited.some(({ end }) => end.x === 100 && end.y === 70));
});
