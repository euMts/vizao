import assert from "node:assert/strict";
import { test } from "node:test";
import { createDiagram, createRectangle, diagramSchema, type DiagramEdge } from "@/modules/diagram/domain/schema";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { createRouteIndex } from "@/modules/diagram/geometry/route-index";

test("a new editor session does not keep undo, selection, or preview state", () => {
  const firstDiagram = { ...createDiagram("first"), nodes: [createRectangle("card", { x: 0, y: 0 })] };
  const first = createEditorStore(firstDiagram, () => {});
  first.getState().selectOnly(["card"]);
  first.getState().dispatch({ type: "rename", name: "Named" });
  assert.equal(first.getState().canUndo, true);
  assert.equal(first.getState().selection.has("card"), true);

  const second = createEditorStore({ ...createDiagram("second"), nodes: [createRectangle("card", { x: 8, y: 8 })] }, () => {});
  assert.equal(second.getState().diagram.id, "second");
  assert.equal(second.getState().diagram.name, "Untitled diagram");
  assert.equal(second.getState().canUndo, false);
  assert.equal(second.getState().canRedo, false);
  assert.equal(second.getState().selection.size, 0);
  assert.equal(second.getState().preview.size, 0);
  assert.equal(second.getState().textEdit, null);
  assert.equal(second.getState().error, null);
});

test("changing the route index drops cached routes and provisional previews", () => {
  const source = { ...createRectangle("source", { x: 0, y: 0 }), size: { width: 40, height: 40 } };
  const target = { ...createRectangle("target", { x: 220, y: 40 }), size: { width: 40, height: 40 } };
  const edge: DiagramEdge = {
    id: "link",
    source: { kind: "attached", nodeId: "source", portId: "right" },
    target: { kind: "attached", nodeId: "target", portId: "left" },
    route: { mode: "auto", kind: "orthogonal" },
    avoidObstacles: true,
    style: {},
  };
  const diagram = diagramSchema.parse({ ...createDiagram("one"), nodes: [source, target], edges: [edge] });
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  const edges = new Map(diagram.edges.map((item) => [item.id, item]));
  const index = createRouteIndex();
  index.bind(diagram.id);
  index.setPreview(new Set(["source"]));
  index.read(diagram.edges[0], nodes, edges);
  assert.ok(index.takeCalculations() >= 1);
  index.bind("two");
  assert.equal(index.isProvisional("link"), false);
  index.read(diagram.edges[0], nodes, edges);
  assert.ok(index.takeCalculations() >= 1);
  assert.equal(index.isProvisional("link"), false);
});
