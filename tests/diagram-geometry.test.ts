import assert from "node:assert/strict";
import { test } from "node:test";
import { createDiagram, createRectangle, type DiagramEdge } from "@/modules/diagram/domain/schema";
import { analyzeDiagram, findEdgeCrossings, findNodeOverlaps } from "@/modules/diagram/geometry/analysis";
import { distanceBetweenPoints, distanceBetweenRectangles, EPSILON, getNodeBounds, getPortPosition, intersectSegments, intersectsNode } from "@/modules/diagram/geometry/primitives";
import { getEdgeLength, getEdgeSegments, resolveEdgeSegments } from "@/modules/diagram/geometry/routes";
import { measureRectangles } from "@/modules/diagram/geometry/rectangles";

const line = (x: number, y: number, endX: number, endY: number) => ({ start: { x, y }, end: { x: endX, y: endY } });
const rectangle = (id: string, x: number, y: number) => ({
  ...createRectangle(id, { x, y }),
  size: { width: 10, height: 10 },
});
const edge = (id: string, start: string, startPort: string, end: string, endPort: string): DiagramEdge => ({
  id, source: { kind: "attached", nodeId: start, portId: startPort }, target: { kind: "attached", nodeId: end, portId: endPort },
  route: { mode: "auto", kind: "straight" }, style: {},
});

test("distinguishes crossings, endpoint touches, overlap and disjoint segments", () => {
  const horizontal = line(0, 0, 10, 0);
  assert.deepEqual(intersectSegments(horizontal, line(5, -5, 5, 5)), { kind: "crossing", point: { x: 5, y: 0 } });
  assert.equal(intersectSegments(horizontal, line(10, 0, 10, 5))?.kind, "touch");
  assert.equal(intersectSegments(horizontal, line(10, 0, 14, 0))?.kind, "touch");
  assert.deepEqual(intersectSegments(horizontal, line(12, 0, 4, 0)), { kind: "overlap", segment: line(4, 0, 10, 0) });
  assert.equal(intersectSegments(horizontal, line(12, 0, 14, 0)), undefined);
  assert.equal(intersectSegments(horizontal, line(2, 1, 9, 1)), undefined);
});

test("handles point segments on, off and at the end of a segment", () => {
  const horizontal = line(0, 0, 10, 0);
  assert.equal(intersectSegments(horizontal, line(5, 0, 5, 0))?.kind, "touch");
  assert.equal(intersectSegments(horizontal, line(5, 1, 5, 1)), undefined);
  assert.equal(intersectSegments(line(0, 0, 0, 0), horizontal)?.kind, "touch");
  assert.equal(intersectSegments(line(0, 0, 0, 0), line(0, 0, 0, 0))?.kind, "touch");
});

test("uses explicit bounds, port offsets, and the distance between rectangle limits", () => {
  const node = rectangle("a", 10, 20);
  assert.deepEqual(getPortPosition(node, "right"), { x: 20, y: 25 });
  assert.deepEqual(getPortPosition(node, "bottom"), { x: 15, y: 30 });
  assert.deepEqual(getPortPosition({ ...node, ports: [{ id: "quarter", side: "top", offset: 0.25 }] }, "quarter"), { x: 12.5, y: 20 });
  assert.equal(getPortPosition(node, "missing"), undefined);
  assert.equal(distanceBetweenPoints({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.equal(distanceBetweenRectangles(getNodeBounds(node), getNodeBounds(rectangle("b", 23, 34))), 5);
  assert.equal(distanceBetweenRectangles(getNodeBounds(node), getNodeBounds(rectangle("b", 20, 20))), 0);
  assert.equal(intersectsNode(line(9, 16, 21, 16), getNodeBounds(node), 3), false);
  assert.equal(intersectsNode(line(9, 16, 21, 16), getNodeBounds(node), 4), true);
});

test("rotates bounds and ports around the center and routes from the rotated port", () => {
  const a = { ...rectangle("a", 0, 0), size: { width: 20, height: 10 }, rotation: 90 };
  const b = rectangle("b", 40, 25);
  const bounds = getNodeBounds(a);
  assert(Math.abs(bounds.left - 5) < EPSILON);
  assert.equal(bounds.top, -5);
  assert.equal(bounds.right, 15);
  assert.equal(bounds.bottom, 15);
  assert.deepEqual(getPortPosition(a, "right"), { x: 10, y: 15 });
  const connection: DiagramEdge = {
    ...edge("rotated", "a", "right", "b", "left"), route: { mode: "auto", kind: "orthogonal" },
  };
  const segments = getEdgeSegments(connection, new Map([[a.id, a], [b.id, b]]));
  assert.deepEqual(segments[0].start, { x: 10, y: 15 });
  assert.equal(segments[0].end.x, 10);
  assert(segments[0].end.y > 15);
  assert(!analyzeDiagram({ ...createDiagram("rotated"), nodes: [a, b], edges: [connection] })
    .some((item) => "nodeId" in item && item.nodeId === a.id));
});

test("measures a rotated card instead of its bounding box for overlaps and crossings", () => {
  const diamond = { ...rectangle("diamond", 0, 0), rotation: 45 };
  const near = { ...rectangle("near", -2, -2), size: { width: 1, height: 1 } };
  const top = { ...rectangle("top", -15, -2), size: { width: 1, height: 1 } };
  const right = { ...rectangle("right", 20, -2), size: { width: 1, height: 1 } };
  const diagram = {
    ...createDiagram("rotated"),
    nodes: [diamond, near, top, right],
    edges: [edge("across", "top", "right", "right", "left")],
  };
  assert.equal(measureRectangles(diamond, near).overlap, false);
  assert(measureRectangles(diamond, near).distance > 0);
  assert(analyzeDiagram(diagram).some((item) => item.kind === "edge-node-intersection" && item.nodeId === diamond.id));
});

test("diagnoses crossing and obstacle invasion, and ignores permitted endpoint contacts", () => {
  const nodes = [
    rectangle("left", 0, 20), rectangle("right", 40, 20),
    rectangle("top", 20, 0), rectangle("bottom", 20, 40), rectangle("obstacle", 30, 22),
  ];
  const diagram = { ...createDiagram("diagram"), nodes, edges: [
    edge("horizontal", "left", "right", "right", "left"),
    edge("vertical", "top", "bottom", "bottom", "top"),
  ] };
  const diagnostics = analyzeDiagram(diagram);
  assert.deepEqual(diagnostics.map(({ kind }) => kind), ["edge-crossing", "edge-node-intersection"]);
  assert.deepEqual(findEdgeCrossings(diagram), [{ kind: "edge-crossing", edgeIds: ["horizontal", "vertical"], point: { x: 25, y: 25 } }]);
  assert.deepEqual(analyzeDiagram({ ...diagram, viewport: { x: 42, y: -30, zoom: 2 } }), diagnostics);
  const length = getEdgeLength(diagram.edges[0], new Map(nodes.map((node) => [node.id, node])));
  assert.equal(length, 30);
});

test("allows contact at a shared port, reports collinear overlap, and routes away from its own node", () => {
  const nodes = [rectangle("a", 0, 0), rectangle("b", 60, 0), rectangle("c", 40, 40), rectangle("d", 38, 0)];
  const first = edge("first", "a", "right", "b", "left");
  const second = edge("second", "a", "right", "c", "left");
  const third = edge("third", "a", "right", "d", "left");
  const diagram = { ...createDiagram("diagram"), nodes, edges: [first, second] };
  assert.deepEqual(findEdgeCrossings(diagram), []);
  assert.deepEqual(findEdgeCrossings({ ...diagram, edges: [first, third] }).map((item) => item.kind), ["edge-overlap"]);
  const directedInside = { ...diagram, edges: [edge("inside", "a", "left", "b", "left")] };
  const segments = getEdgeSegments(directedInside.edges[0], new Map(nodes.map((node) => [node.id, node])));
  assert.deepEqual(segments[0].start, { x: 0, y: 5 });
  assert.deepEqual(segments.at(-1)?.end, { x: 60, y: 5 });
  assert(!analyzeDiagram(directedInside).some((item) => "nodeId" in item && item.nodeId === "a" && item.kind === "edge-node-intersection"));
});

test("differentiates node overlap from insufficient clearance", () => {
  const diagram = { ...createDiagram("diagram"), nodes: [rectangle("a", 0, 0), rectangle("b", 13, 0), rectangle("c", 6, 0)] };
  assert.deepEqual(findNodeOverlaps(diagram).map((item) => item.kind), ["node-overlap", "node-overlap"]);
  assert.deepEqual(findNodeOverlaps(diagram, 4).map((item) => item.kind), ["node-clearance", "node-overlap", "node-overlap"]);
});

test("resolves deterministic orthogonal paths and removes consecutive or redundant collinear points", () => {
  const a = rectangle("a", 0, 0);
  const b = rectangle("b", 60, 40);
  const nodes = new Map([["a", a], ["b", b]]);
  const base = edge("route", "a", "right", "b", "left");
  const auto = { ...base, route: { mode: "auto", kind: "orthogonal" } } as const;
  assert.deepEqual(getEdgeSegments(auto, nodes), getEdgeSegments(auto, nodes));
  assert(getEdgeSegments(auto, nodes).every(({ start, end }) => start.x === end.x || start.y === end.y));
  const manual: DiagramEdge = { ...base, route: { mode: "manual", kind: "orthogonal", waypoints: [
    { x: 20, y: 5 }, { x: 20, y: 5 }, { x: 30, y: 5 }, { x: 30, y: 45 },
  ] } };
  assert.deepEqual(getEdgeSegments(manual, nodes), [line(10, 5, 30, 5), line(30, 5, 30, 45), line(30, 45, 60, 45)]);
});

test("keeps an existing route through its waypoints when a card moves over the free endpoint", () => {
  const card = rectangle("a", 40, 0);
  const nodes = new Map([[card.id, card]]);
  const connection: DiagramEdge = {
    id: "manual", source: { kind: "attached", nodeId: card.id, portId: "right" },
    target: { kind: "free", point: { x: 45, y: 5 } },
    route: { mode: "manual", kind: "polyline", waypoints: [{ x: 65, y: 5 }, { x: 65, y: 25 }] },
    style: {},
  };

  assert.equal(resolveEdgeSegments(connection, nodes), undefined);
  assert.deepEqual(getEdgeSegments(connection, nodes), [line(50, 5, 65, 5), line(65, 5, 65, 25), line(65, 25, 45, 5)]);
});
