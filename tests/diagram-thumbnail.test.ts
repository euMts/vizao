import assert from "node:assert/strict";
import { test } from "node:test";
import { createDiagram, createRectangle, diagramSchema, type DiagramEdge } from "@/modules/diagram/domain/schema";
import { diagramThumbnail } from "@/modules/diagram/domain/thumbnail";

function card(id: string, x: number, y: number, extra: Record<string, unknown> = {}) {
  return { ...createRectangle(id, { x, y }), size: { width: 80, height: 40 }, ...extra };
}

test("thumbnails draw saved cards and omit hidden ones", () => {
  const visible = card("card", 20, 30, {
    style: { fill: "#112233", borderWidth: 3 },
    data: { label: "Visible card", metadata: {} },
    rotation: 0,
  });
  const hidden = card("secret", 400, 400, { hidden: true });
  const edge: DiagramEdge = {
    id: "link",
    source: { kind: "attached", nodeId: "card", portId: "right" },
    target: { kind: "attached", nodeId: "secret", portId: "left" },
    route: { mode: "manual", kind: "polyline", waypoints: [{ x: 140, y: 80 }] },
    style: { stroke: "#abcdef", lineStyle: "dashed" },
  };
  const preview = diagramThumbnail(diagramSchema.parse({
    ...createDiagram("thumb"), nodes: [visible, hidden], edges: [edge],
  }));
  assert.equal(preview.empty, false);
  assert.equal(preview.nodes.length, 1);
  assert.equal(preview.nodes[0].style.fill, "#112233");
  assert.equal(preview.nodes[0].style.borderWidth, 3);
  assert.equal(preview.nodes[0].label, "Visible card");
  assert.equal(preview.edges.length, 0);
  assert.ok(preview.bounds.width > visible.size.width);
  const turned = diagramThumbnail(diagramSchema.parse({
    ...createDiagram("turned"), nodes: [card("card", 20, 30, { rotation: 90 })], edges: [],
  }));
  assert.equal(turned.nodes[0].rotation, 90);
  assert.ok(turned.bounds.height > turned.bounds.width);
});

test("manual waypoints stay in the thumbnail and an empty diagram stays empty", () => {
  const source = card("source", 0, 0);
  const target = card("target", 180, 40);
  const edge: DiagramEdge = {
    id: "link",
    source: { kind: "attached", nodeId: "source", portId: "right" },
    target: { kind: "attached", nodeId: "target", portId: "left" },
    route: { mode: "manual", kind: "polyline", waypoints: [{ x: 120, y: 10 }] },
    style: { stroke: "#445566", lineStyle: "dashed", strokeWidth: 2, arrowEnd: false },
  };
  const preview = diagramThumbnail(diagramSchema.parse({
    ...createDiagram("route"), nodes: [source, target], edges: [edge],
  }));
  assert.equal(preview.edges.length, 1);
  assert.equal(preview.edges[0].stroke, "#445566");
  assert.equal(preview.edges[0].strokeDasharray, "10 6");
  assert.equal(preview.edges[0].arrow, false);
  assert.match(preview.edges[0].d, /120 10/);
  assert.equal(diagramThumbnail(createDiagram("empty")).empty, true);
  assert.deepEqual(diagramThumbnail(createDiagram("empty")).nodes, []);
});

test("thumbnails follow the automatic obstacle route around a card", () => {
  const source = card("source", 0, 0);
  const obstacle = card("obstacle", 120, 0);
  const target = card("target", 240, 0);
  const edge: DiagramEdge = {
    id: "link",
    source: { kind: "attached", nodeId: "source", portId: "right" },
    target: { kind: "attached", nodeId: "target", portId: "left" },
    route: { mode: "auto", kind: "orthogonal" },
    avoidObstacles: true,
    style: {},
  };
  const preview = diagramThumbnail(diagramSchema.parse({
    ...createDiagram("obstacle-route"), nodes: [source, obstacle, target], edges: [edge],
  }));
  assert.equal(preview.edges.length, 1);
  assert.match(preview.edges[0].d, /L .* L /);
  assert.equal(preview.edges[0].arrow, true);
});
