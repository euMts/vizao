import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram } from "@/modules/diagram/domain/commands";
import { createDiagram, createRectangle, diagramSchema, type DiagramEdge } from "@/modules/diagram/domain/schema";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";

const a = createRectangle("a", { x: 0, y: 0 });
const b = createRectangle("b", { x: 300, y: 120 });
const edge: DiagramEdge = {
  id: "edge",
  source: { kind: "attached", nodeId: "a", portId: "right" },
  target: { kind: "attached", nodeId: "b", portId: "left" },
  route: { mode: "manual", kind: "orthogonal", waypoints: [{ x: 230, y: 40 }, { x: 230, y: 160 }] },
  style: {},
};
const diagram = { ...createDiagram("diagram"), nodes: [a, b], edges: [edge] };

test("accepts old cards without rotation and validates the rotate command", () => {
  assert(diagramSchema.safeParse(diagram).success);
  const result = editDiagram(diagram, { type: "rotateNode", id: a.id, rotation: 45 });
  if (!result.ok) assert.fail(result.message);
  assert.equal(result.diagram.nodes[0].rotation, 45);
  assert.deepEqual(result.diagram.nodes[0].position, a.position);
  assert.deepEqual(result.diagram.edges, [edge]);
  assert.equal(editDiagram(diagram, { type: "rotateNode", id: a.id, rotation: Infinity }).ok, false);
});

test("moving an endpoint preserves manual points and resolves orthogonal segments from the new anchor", () => {
  // Approach the two waypoints in order without retracing the vertical segment.
  const result = editDiagram(diagram, { type: "moveNodes", positions: [{ id: "a", position: { x: 30, y: -10 } }] });
  if (!result.ok) assert.fail(result.message);
  assert.deepEqual(result.diagram.edges[0].route, edge.route);
  const segments = getEdgeSegments(result.diagram.edges[0], new Map(result.diagram.nodes.map((node) => [node.id, node])));
  assert.deepEqual(segments[0].start, { x: 190, y: 30 });
  assert.deepEqual(segments.at(-1)?.end, { x: 300, y: 160 });
  assert(segments.every(({ start, end }) => start.x === end.x || start.y === end.y));
  assert(segments.some(({ start, end }) => start.x === 230 && end.x === 230 && Math.min(start.y, end.y) <= 40 && Math.max(start.y, end.y) >= 40));
  assert.deepEqual(diagram.nodes[0].position, { x: 0, y: 0 });
});

test("deleting a node removes attached edges atomically", () => {
  const result = editDiagram(diagram, { type: "removeElements", nodeIds: ["a"], edgeIds: [] });
  if (!result.ok) assert.fail(result.message);
  assert.deepEqual(result.diagram.nodes, [b]);
  assert.deepEqual(result.diagram.edges, []);
  assert(diagramSchema.safeParse(result.diagram).success);
});

test("rejects duplicate IDs, invalid geometry and orphaned connections", () => {
  assert.equal(editDiagram(diagram, { type: "addNode", node: a }).ok, false);
  assert.equal(editDiagram(diagram, { type: "resizeNode", id: a.id, size: { width: 0, height: 10 } }).ok, false);
  assert.equal(editDiagram(diagram, { type: "moveNodes", positions: [{ id: a.id, position: { x: Infinity, y: 0 } }] }).ok, false);
  assert.equal(diagramSchema.safeParse({ ...diagram, nodes: [a] }).success, false);
  assert.equal(diagramSchema.safeParse({ ...diagram, nodes: [{ ...a, ports: [...a.ports, a.ports[0]] }, b] }).success, false);
  assert.equal(diagramSchema.safeParse({ ...diagram, edges: [{ ...edge, target: { kind: "attached", nodeId: "b", portId: "missing" } }] }).success, false);
});
