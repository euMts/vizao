import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram } from "@/modules/diagram/domain/commands";
import { parseFragment, serializeFragment } from "@/modules/diagram/domain/fragments";
import {
  createDiagram, createRectangle, createShape, diagramSchema, type DiagramEdge, type DiagramNode,
} from "@/modules/diagram/domain/schema";
import { pathMidpoint, placeToolbar } from "@/modules/diagram/editor/contextual-placement";
import { adaptEdges } from "@/modules/diagram/editor/flow-edge-adapter";
import { cardControls } from "@/modules/diagram/editor/selection-properties";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";

const first = createRectangle("first", { x: 0, y: 0 });
const second = { ...createRectangle("second", { x: 400, y: 160 }), rotation: 30 };
const nodes = new Map([[first.id, first], [second.id, second]]);
const edge: DiagramEdge = {
  id: "wire",
  source: { kind: "attached", nodeId: first.id, portId: "left" },
  target: { kind: "attached", nodeId: second.id, portId: "top" },
  route: { mode: "auto", kind: "orthogonal" },
  style: { stroke: "#245078", strokeWidth: 2, lineStyle: "dashed", arrowEnd: true },
  data: { label: "Dependency" },
};
const diagram = { ...createDiagram("drawing"), nodes: [first, second], edges: [edge] };
const waypoints = [{ x: -30, y: 100 }, { x: 300, y: 100 }];
const routes: DiagramEdge["route"][] = [
  { mode: "auto", kind: "straight" },
  { mode: "auto", kind: "orthogonal" },
  { mode: "auto", kind: "curved" },
  { mode: "manual", kind: "orthogonal", waypoints },
  { mode: "manual", kind: "polyline", waypoints },
  { mode: "manual", kind: "curved", control: { x: -90, y: 270 } },
];

for (const route of routes) {
  test(`reverses the exact rendered path for ${route.mode} ${route.kind} with attached or free endpoints`, () => {
    for (const target of [edge.target, { kind: "free", point: { x: 340, y: 200 } }] as const) {
      const original = { ...edge, route, target };
      const before = { ...diagram, edges: [original] };
      const result = editDiagram(before, { type: "reverseEdge", id: edge.id });
      if (!result.ok) assert.fail(result.message);
      const [reversed] = diagramSchema.parse(JSON.parse(JSON.stringify(result.diagram))).edges;
      assert.equal(reversed.id, original.id);
      assert.deepEqual(reversed.source, original.target);
      assert.deepEqual(reversed.target, original.source);
      assert.deepEqual(reversed.style, original.style);
      assert.deepEqual(reversed.data, original.data);
      const originalSegments = getEdgeSegments(original, nodes);
      assert(originalSegments.length > 0);
      assert.deepEqual(getEdgeSegments(reversed, nodes), [...originalSegments].reverse()
        .map(({ start, end }) => ({ start: end, end: start })));
      assert.deepEqual(reversed.route, route.mode === "manual" && route.kind !== "curved"
        ? { ...route, waypoints: [...route.waypoints].reverse() } : route);

      const oldFlow = adaptEdges(new Map([[original.id, original]]), nodes, new Set(), new Set());
      const newFlow = adaptEdges(new Map([[reversed.id, reversed]]), nodes, new Set(), new Set());
      assert.equal(newFlow.edges[0].source, oldFlow.edges[0].target);
      assert.equal(newFlow.edges[0].target, oldFlow.edges[0].source);
      assert.equal(newFlow.edges[0].sourceHandle, oldFlow.edges[0].targetHandle);
      assert.equal(newFlow.edges[0].targetHandle, oldFlow.edges[0].sourceHandle);
      assert.deepEqual(newFlow.anchors, oldFlow.anchors);

      const restored = editDiagram(result.diagram, { type: "reverseEdge", id: edge.id });
      if (!restored.ok) assert.fail(restored.message);
      assert.deepEqual(restored.diagram.edges, before.edges);
    }
  });
}

test("text formatting stays available while fill and border stay on painted shapes", () => {
  const store = createEditorStore(diagram, () => {});
  const dispatch = store.getState().dispatch;
  const textIds = cardControls(createShape("text", "caption", { x: 0, y: 0 }), dispatch).flat().map(({ id }) => id);
  const shapeIds = cardControls(first, dispatch).flat().map(({ id }) => id);
  assert.deepEqual(textIds, ["horizontal", "vertical", "font", "text", "card"]);
  assert.equal(textIds.includes("fill"), false);
  assert.equal(textIds.includes("border"), false);
  assert.equal(shapeIds.includes("fill"), true);
  assert.equal(shapeIds.includes("border"), true);
});

test("persists optional visual styles through saved and clipboard contracts", () => {
  const style: DiagramNode["style"] = {
    fill: "#00ffaa", fillOpacity: 0, border: "#aa0022", borderOpacity: 45, borderWidth: 4,
    textColor: "#443355", fontSize: 20, horizontalAlign: "right", verticalAlign: "bottom",
  };
  const store = createEditorStore(diagram, () => {});
  const { dispatch, undo, redo } = store.getState();
  dispatch({ type: "styleNode", id: first.id, style });
  dispatch({ type: "styleEdge", id: edge.id, style: { arrowEnd: false, stroke: "#000000", lineStyle: "solid" } });
  const saved = diagramSchema.parse(JSON.parse(JSON.stringify(store.getState().diagram)));
  assert.deepEqual(saved.nodes[0].style, style);
  assert.deepEqual(saved.nodes[0].size, first.size);
  assert.deepEqual(saved.edges[0].style, { ...edge.style, arrowEnd: false, stroke: "#000000", lineStyle: "solid" });
  assert.deepEqual(getEdgeSegments(saved.edges[0], nodes), getEdgeSegments(edge, nodes));
  const fragment = { nodes: saved.nodes, edges: saved.edges };
  assert.deepEqual(parseFragment(serializeFragment(fragment)), fragment);
  undo();
  assert.deepEqual(store.getState().diagram.edges[0].style, edge.style);
  redo();
  assert.deepEqual(store.getState().diagram.edges[0].style, saved.edges[0].style);
  assert.deepEqual(diagramSchema.parse(diagram).nodes[0].style, {});
  assert.equal(editDiagram(saved, { type: "styleNode", id: first.id, style: { fillOpacity: 101 } }).ok, false);
  assert.equal(editDiagram(saved, { type: "styleNode", id: first.id, style: { fontSize: 0 } }).ok, false);
});

test("a continuous opacity gesture renders each value and creates one undo step", () => {
  const values: Array<number | undefined> = [];
  const store = createEditorStore(diagram, (snapshot) => values.push(snapshot.nodes[0].style.fillOpacity));
  const { dispatch, undo, redo } = store.getState();
  const drag = Symbol();
  for (const fillOpacity of [80, 60, 40]) dispatch({ type: "styleNode", id: first.id, style: { fillOpacity } }, drag);
  assert.deepEqual(values, [80, 60, 40]);
  dispatch({ type: "styleNode", id: first.id, style: { borderOpacity: 25 } }, Symbol());
  undo();
  assert.deepEqual(store.getState().diagram.nodes[0].style, { fillOpacity: 40 });
  undo();
  assert.deepEqual(store.getState().diagram.nodes[0].style, {});
  redo();
  assert.deepEqual(store.getState().diagram.nodes[0].style, { fillOpacity: 40 });
});

test("uses the midpoint along the rendered segments and keeps the toolbar inside the canvas", () => {
  assert.deepEqual(pathMidpoint([
    { start: { x: 0, y: 0 }, end: { x: 0, y: 90 } },
    { start: { x: 0, y: 90 }, end: { x: 30, y: 90 } },
  ]), { x: 0, y: 60 });

  const canvas = { width: 200, height: 160 };
  const toolbar = { width: 110, height: 32 };
  assert.deepEqual(placeToolbar({ left: 70, top: 70, right: 130, bottom: 120 }, canvas, toolbar, []), { x: 45, y: 38 });
  assert.deepEqual(placeToolbar({ left: 175, top: 16, right: 195, bottom: 70 }, canvas, toolbar, []), { x: 84, y: 70 });
  assert.deepEqual(placeToolbar({ left: 70, top: 70, right: 130, bottom: 120 }, canvas, toolbar, [
    { left: 0, top: 0, right: 180, bottom: 50 },
  ]), { x: 45, y: 120 });
});
