import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { createDiagram, createRectangle, diagramSchema, type Diagram, type DiagramEdge, type DiagramNode } from "@/modules/diagram/domain/schema";
import { findEdgeCrossings, parallelConnectionSpacing } from "@/modules/diagram/geometry/analysis";
import { createRouteIndex } from "@/modules/diagram/geometry/route-index";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";

const card = (id: string, x: number, y: number, width = 100, height = 120): DiagramNode =>
  ({ ...createRectangle(id, { x, y }), size: { width, height } });
const link = (id: string, source: string, target: string, from = "right", to = "left"): DiagramEdge => ({
  id, source: { kind: "attached", nodeId: source, portId: from }, target: { kind: "attached", nodeId: target, portId: to },
  route: { mode: "auto", kind: "orthogonal" }, avoidObstacles: true, style: {},
});
const build = (nodes: DiagramNode[], edges: DiagramEdge[]) => diagramSchema.parse({ ...createDiagram("distribution"), nodes, edges });

function maps(diagram: Diagram) {
  return [new Map(diagram.nodes.map((node) => [node.id, node])), new Map(diagram.edges.map((edge) => [edge.id, edge]))] as const;
}

function routes(diagram: Diagram) {
  const [nodes, edges] = maps(diagram);
  const direct = Object.fromEntries(diagram.edges.map((edge) => [edge.id, getEdgeSegments(edge, nodes, edges)]));
  const index = createRouteIndex();
  index.bind(diagram.id);
  for (const edge of diagram.edges) assert.deepEqual(index.read(edge, nodes, edges), direct[edge.id]);
  return direct;
}

function startHeights(diagram: Diagram) {
  return Object.fromEntries(Object.entries(routes(diagram)).map(([id, segments]) => [id, Math.round(segments[0].start.y * 100) / 100]));
}

function apply(diagram: Diagram, command: DiagramCommand) {
  const result = editDiagram(diagram, command);
  assert.ok(result.ok);
  return result.diagram;
}

const hub = card("hub", 0, 200);
const top = card("top", 400, 0);
const middle = card("middle", 400, 200);
const bottom = card("bottom", 400, 400);

test("connections on one side split it evenly in the order of their other ends", () => {
  assert.deepEqual(startHeights(build([hub, middle], [link("only", "hub", "middle")])), { only: 260 });
  assert.deepEqual(startHeights(build([hub, top, bottom], [link("a", "hub", "bottom"), link("b", "hub", "top")])), { a: 280, b: 240 });
  const three = build([hub, top, middle, bottom], [link("a", "hub", "bottom"), link("b", "hub", "middle"), link("c", "hub", "top")]);
  assert.deepEqual(startHeights(three), { a: 290, b: 260, c: 230 });
  assert.deepEqual(findEdgeCrossings(three), []);
  assert.deepEqual(three.edges[0].source, { kind: "attached", nodeId: "hub", portId: "right" });
});

test("removing or hiding a connected card centers the remaining connections again", () => {
  const pair = build([hub, top, bottom], [link("up", "hub", "top"), link("down", "hub", "bottom")]);
  assert.deepEqual(startHeights(apply(pair, { type: "removeElements", nodeIds: [], edgeIds: ["down"] })), { up: 260 });
  assert.equal(startHeights(apply(pair, { type: "setHidden", ids: ["bottom"], hidden: true })).up, 260);
});

test("an endpoint placed by hand keeps its offset and occupies the nearest part", () => {
  const manual: DiagramEdge = { ...link("manual", "hub", "bottom"), source: { kind: "attached", nodeId: "hub", side: "right", offset: 0.5 } };
  const heights = startHeights(build([hub, top, middle, bottom], [manual, link("up", "hub", "top"), link("level", "hub", "middle")]));
  assert.deepEqual(heights, { manual: 260, up: 230, level: 290 });
});

function middleRun(diagram: Diagram, id: string) {
  const run = routes(diagram)[id].find(({ start, end }) => start.x === end.x);
  assert.ok(run);
  return run.start.x;
}

test("intermediate runs of different connections open parallel lanes", () => {
  const nodes = [card("a", 0, 0), card("b", 0, 200), card("c", 400, 300), card("d", 400, 500)];
  const diagram = build(nodes, [link("first", "a", "c"), link("second", "b", "d")]);
  assert.equal(middleRun(build(nodes, [link("first", "a", "c")]), "first"), 112);
  const lanes = [middleRun(diagram, "first"), middleRun(diagram, "second")].sort((a, b) => a - b);
  assert.deepEqual(lanes, [112, 128]);
  assert.equal(findEdgeCrossings(diagram).some(({ kind }) => kind === "edge-overlap" || kind === "edge-proximity"), false);
});

test("lanes stay out of the clearance around cards", () => {
  const walls = [card("left-wall", 150, 250, 85, 40), card("right-wall", 280, 250, 85, 40)];
  const nodes = [card("a", 0, 0), card("b", 0, 200), card("c", 400, 300), card("d", 400, 500), ...walls];
  const diagram = build(nodes, [link("first", "a", "c"), link("second", "b", "d")]);
  const [cards, edges] = maps(diagram);
  for (const edge of diagram.edges) {
    for (const { start, end } of getEdgeSegments(edge, cards, edges)) {
      for (const wall of walls) {
        const clear = Math.max(start.x, end.x) <= wall.position.x - parallelConnectionSpacing + 0.001 ||
          Math.min(start.x, end.x) >= wall.position.x + wall.size.width + parallelConnectionSpacing - 0.001 ||
          Math.max(start.y, end.y) <= wall.position.y - parallelConnectionSpacing + 0.001 ||
          Math.min(start.y, end.y) >= wall.position.y + wall.size.height + parallelConnectionSpacing - 0.001;
        assert.ok(clear, `${edge.id} enters the clearance of ${wall.id}`);
      }
    }
  }
});

test("a branch leaves from the separated path of its parent", () => {
  const nodes = [card("a", 0, 0), card("b", 0, 200), card("c", 400, 300), card("d", 400, 500), card("e", 320, 100, 40, 40)];
  const branch: DiagramEdge = {
    ...link("branch", "a", "e"), source: { kind: "free", point: { x: 250, y: 200 } }, branch: { edgeId: "first", offset: 0.5 },
  };
  const result = routes(build(nodes, [link("first", "a", "c"), link("second", "b", "d"), branch]));
  const start = result.branch[0].start;
  assert.ok(result.first.some((segment) =>
    Math.min(segment.start.x, segment.end.x) <= start.x && start.x <= Math.max(segment.start.x, segment.end.x) &&
    Math.min(segment.start.y, segment.end.y) <= start.y && start.y <= Math.max(segment.start.y, segment.end.y)));
});

test("a cached index follows slot and lane changes as cards move and connections come and go", () => {
  const index = createRouteIndex();
  let diagram = build([hub, top, middle, bottom, card("other", 0, 0)], [link("a", "hub", "bottom"), link("b", "hub", "middle"), link("c", "hub", "top")]);
  const check = () => {
    const [nodes, edges] = maps(diagram);
    index.bind(diagram.id);
    for (const edge of diagram.edges) assert.deepEqual(index.read(edge, nodes, edges), getEdgeSegments(edge, nodes, edges), edge.id);
  };
  check();
  diagram = apply(diagram, { type: "moveNodes", positions: [{ id: "top", position: { x: 400, y: 640 } }] });
  check();
  diagram = apply(diagram, { type: "connectPorts", edge: link("d", "other", "bottom") });
  check();
  diagram = apply(diagram, { type: "removeElements", nodeIds: ["middle"], edgeIds: [] });
  check();
});
