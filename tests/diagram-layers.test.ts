import assert from "node:assert/strict";
import test from "node:test";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { cloneFragment, getFragment, parseFragment, serializeFragment, translateFragment } from "@/modules/diagram/domain/fragments";
import { getNodeOrder, type NodeOrderOperation } from "@/modules/diagram/domain/node-order";
import { createDiagram, createRectangle, createShape, diagramSchema, type Diagram, type DiagramEdge } from "@/modules/diagram/domain/schema";
import { cardLayerRanks } from "@/modules/diagram/editor/canvas-layers";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { analyzeDiagram } from "@/modules/diagram/geometry/analysis";
import { distanceToNode } from "@/modules/diagram/geometry/primitives";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";

const a = createRectangle("a", { x: 0, y: 0 });
const b = { ...createShape("text", "b", { x: 40, y: 20 }), data: { label: "Note", metadata: {} } };
const c = createShape("aws.lambda", "c", { x: 700, y: 90 });
const d = createRectangle("d", { x: 90, y: 45 });
const e = createRectangle("e", { x: 500, y: 370 });
const edge: DiagramEdge = {
  id: "wire",
  source: { kind: "attached", nodeId: "e", side: "right", offset: 0.5 },
  target: { kind: "attached", nodeId: "c", side: "bottom", offset: 0.5 },
  route: { mode: "manual", kind: "polyline", waypoints: [{ x: 760, y: 400 }] },
  style: {},
};
const legacy: Diagram = { ...createDiagram("layers"), nodes: [a, b, c, d, e], edges: [edge] };

function edit(diagram: Diagram, command: DiagramCommand) {
  const result = editDiagram(diagram, command);
  assert(result.ok);
  return result.diagram;
}

function reorder(diagram: Diagram, operation: NodeOrderOperation, ...ids: string[]) {
  return edit(diagram, { type: "reorderNodes", operation, ids });
}

test("all layer operations work for single cards and for noncontiguous selections in any input order", () => {
  const cases = [
    ["front", "abdec", "acebd"],
    ["forward", "abdce", "acbed"],
    ["backward", "acbde", "badce"],
    ["back", "cabde", "bdace"],
  ] as const;
  for (const [operation, single, multiple] of cases) {
    assert.equal(getNodeOrder(reorder(legacy, operation, "c")).join(""), single);
    assert.equal(getNodeOrder(reorder(legacy, operation, "d", "b")).join(""), multiple);
  }
  assert.equal(getNodeOrder(reorder(legacy, "forward", "b", "c")).join(""), "adbce");
  assert.equal(reorder(legacy, "front", "d", "e"), legacy);
  assert.equal(reorder(legacy, "backward", "a", "b"), legacy);
  assert.equal(reorder(legacy, "back"), legacy);
});

test("overlap gives the foremost outline the highest click target rank and leaves exposed cards accessible", () => {
  const hitRank = (diagram: Diagram, x: number, y: number) => {
    const ranks = cardLayerRanks(getNodeOrder(diagram));
    return diagram.nodes.filter((node) => distanceToNode({ x, y }, node) === 0)
      .sort((left, right) => ranks.get(right.id)! - ranks.get(left.id)!)[0]?.id;
  };
  const first = { ...legacy, nodes: [a, d], edges: [] };
  assert.equal(hitRank(first, 100, 55), "d");
  assert.equal(hitRank(first, 15, 15), "a");
  const reordered = reorder(first, "front", "a");
  assert.equal(hitRank(reordered, 100, 55), "a");
  assert.equal(hitRank(reordered, d.position.x + d.size.width - 1, 55), "d");
});

test("geometry and manual connections remain identical through reorder, save, undo and redo", () => {
  const saves: Diagram[] = [];
  const store = createEditorStore(legacy, (diagram) => saves.push(diagram));
  const { dispatch, selectOnly, undo, redo } = store.getState();
  selectOnly(["b", "c", edge.id]);
  const selection = store.getState().selection;
  dispatch({ type: "reorderNodes", ids: ["c", "b"], operation: "front" });
  const reordered = store.getState().diagram;
  assert.equal(store.getState().selection, selection);
  assert.equal(reordered.nodes, legacy.nodes);
  assert.equal(reordered.edges, legacy.edges);
  assert.deepEqual(analyzeDiagram(reordered), analyzeDiagram(legacy));
  const segments = (diagram: Diagram) => getEdgeSegments(diagram.edges[0], new Map(diagram.nodes.map((node) => [node.id, node])));
  assert(segments(legacy).length > 0);
  assert.deepEqual(segments(reordered), segments(legacy));
  dispatch({ type: "reorderNodes", ids: ["b", "c"], operation: "forward" });
  assert.equal(saves.length, 1);
  undo();
  assert.equal(getNodeOrder(store.getState().diagram).join(""), "abcde");
  assert.equal(store.getState().canUndo, false);
  redo();
  assert.equal(getNodeOrder(store.getState().diagram).join(""), "adebc");
  const restored = diagramSchema.parse(JSON.parse(JSON.stringify(saves.at(-1))));
  assert.deepEqual(restored, reordered);
  assert.deepEqual(segments(restored), segments(legacy));
  const moved = edit(restored, { type: "moveNodes", positions: [{ id: "d", position: { x: 10, y: 10 } }] });
  const resized = edit(moved, { type: "resizeNode", id: "d", size: { width: 200, height: 100 } });
  assert.deepEqual(getNodeOrder(resized), getNodeOrder(reordered));
});

test("saved order survives shuffled node records and validates IDs, while legacy diagrams keep their saved order", () => {
  assert.deepEqual(getNodeOrder(diagramSchema.parse({ ...legacy, schemaVersion: 1 })), ["a", "b", "c", "d", "e"]);
  const reordered = reorder(legacy, "back", "d");
  const parsed = diagramSchema.parse({ ...reordered, nodes: [...reordered.nodes].reverse() });
  assert.equal(getNodeOrder(parsed).join(""), "dabce");
  for (const nodeOrder of [["a"], ["a", "b", "c", "d", "d"], ["a", "b", "c", "d", "wire"]]) {
    assert.equal(diagramSchema.safeParse({ ...legacy, nodeOrder }).success, false);
  }
});

test("new cards, duplicates and pasted cards append, and deletion removes their layer entries", () => {
  const reordered = reorder(legacy, "front", "a");
  const withNew = edit(reordered, { type: "addNode", node: createRectangle("new", { x: 0, y: 0 }) });
  assert.deepEqual(getNodeOrder(withNew), ["b", "c", "d", "e", "a", "new"]);
  const fragment = getFragment(withNew, new Set(["a", "c", "b"]));
  assert.deepEqual(fragment.nodes.map(({ id }) => id), ["b", "c", "a"]);
  const pasted = parseFragment(serializeFragment(fragment));
  assert(pasted);
  let id = 0;
  let diagram = withNew;
  for (const source of [fragment, pasted]) {
    const copy = translateFragment(cloneFragment(source, diagram, () => `copy-${++id}`), { x: 24, y: 24 });
    diagram = edit(diagram, { type: "addElements", ...copy });
    assert.deepEqual(getNodeOrder(diagram).slice(-3), copy.nodes.map(({ id }) => id));
    assert.deepEqual(copy.nodes.map(({ type }) => type), [b.type, c.type, a.type]);
  }
  const deleted = edit(diagram, { type: "removeElements", nodeIds: ["a", "copy-2", "c"], edgeIds: [] });
  assert.deepEqual(getNodeOrder(deleted), getNodeOrder(diagram).filter((id) => !["a", "copy-2", "c"].includes(id)));
  assert.equal(deleted.edges.length, 0);
  assert(diagramSchema.safeParse(deleted).success);
});
