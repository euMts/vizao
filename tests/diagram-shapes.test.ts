import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFragment, serializeFragment } from "@/modules/diagram/domain/fragments";
import { createDiagram, createShape, diagramSchema, type DiagramEdge } from "@/modules/diagram/domain/schema";
import { shapeCategories, shapeIds, shapeSides, shapes } from "@/modules/diagram/domain/shapes";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { analyzeDiagram, findNodeOverlaps } from "@/modules/diagram/geometry/analysis";
import {
  distanceBetweenPoints, distanceToSegment, nodeOutline, outlineSegments,
  projectToPerimeter, resolvePerimeterAnchor,
} from "@/modules/diagram/geometry/primitives";
import { getEdgeSegments, resolveEdgeSegments } from "@/modules/diagram/geometry/routes";

test("registered shapes resolve rotated perimeter locations on their rendered outlines", () => {
  for (const id of shapeIds) {
    const original = createShape(id, id, { x: -30, y: 60 });
    const node = { ...original, rotation: 37, size: { width: 210, height: 90 } };
    const outline = outlineSegments(nodeOutline(node));
    for (const side of shapeSides) {
      for (const offset of [0, .25, .5, .75, 1]) {
        const { point } = resolvePerimeterAnchor(node, { side, offset });
        assert(outline.some((edge) => distanceToSegment(point, edge) < 1e-6), `${id} ${side} ${offset}`);
        const [projection] = projectToPerimeter(node, point);
        const recovered = resolvePerimeterAnchor(node, projection.location).point;
        assert(distanceBetweenPoints(recovered, point) < 1e-6, `${id} ${side} ${offset} round-trip`);
      }
    }
  }
});

test("geometry ignores empty corners of non-rectangular bounds", () => {
  const circle = createShape("circle", "circle", { x: 0, y: 0 });
  const corner = { ...createShape("square", "corner", { x: 0, y: 0 }), size: { width: 10, height: 10 } };
  const shapes = { ...createDiagram("shapes"), nodes: [circle, corner] };
  assert.deepEqual(findNodeOverlaps(shapes), []);
  assert.equal(findNodeOverlaps({ ...shapes, nodes: [circle, { ...corner, position: { x: 40, y: 40 } }] })[0]?.kind, "node-overlap");

  const edge: DiagramEdge = {
    id: "across",
    source: { kind: "free", point: { x: -20, y: 4 } },
    target: { kind: "free", point: { x: 18, y: 4 } },
    route: { mode: "auto", kind: "straight" },
    style: {},
  };
  assert.deepEqual(analyzeDiagram({ ...shapes, nodes: [circle], edges: [edge] }), []);
  const crossing: DiagramEdge = {
    ...edge,
    source: { kind: "free", point: { x: -20, y: 56 } },
    target: { kind: "free", point: { x: 132, y: 56 } },
  };
  assert(analyzeDiagram({ ...shapes, nodes: [circle], edges: [crossing] })
    .some(({ kind }) => kind === "edge-node-intersection"));
});

test("a text element keeps its own type, multiline label, and text formatting without paint overrides", () => {
  const text = createShape("text", "caption", { x: 12, y: 8 });
  assert.equal(text.type, "text");
  assert.deepEqual(text.style, {});
  assert.equal(shapes.text.capabilities.fill, false);
  assert.equal(shapes.text.capabilities.border, false);
  assert.equal(shapes.text.capabilities.text, true);
  assert.equal(shapes.text.capabilities.resize, true);
  assert.equal(shapes.text.capabilities.connect, true);
  assert.equal(shapes.text.quickOrder, undefined);
  assert.equal(shapes.text.category in shapeCategories, false);
  const store = createEditorStore(createDiagram("notes"), () => {});
  const { dispatch, undo, redo } = store.getState();
  dispatch({ type: "addNode", node: { ...text, data: { ...text.data, label: "Draft" } } });
  const label = "First line\nSecond line";
  dispatch({
    type: "updateNode", id: text.id, label,
    style: { fontSize: 18, textColor: "#12395d", horizontalAlign: "left", verticalAlign: "top" },
  });
  const saved = diagramSchema.parse(JSON.parse(JSON.stringify(store.getState().diagram)));
  assert.equal(saved.nodes[0].type, "text");
  assert.equal(saved.nodes[0].data.label, label);
  assert.equal(saved.nodes[0].style.fill, undefined);
  assert.equal(saved.nodes[0].style.border, undefined);
  assert.equal(saved.nodes[0].style.fontSize, 18);
  const fragment = { nodes: saved.nodes, edges: saved.edges };
  assert.deepEqual(parseFragment(serializeFragment(fragment)), fragment);
  undo();
  assert.equal(store.getState().diagram.nodes[0].data.label, "Draft");
  undo();
  assert.equal(store.getState().diagram.nodes.length, 0);
  redo();
  redo();
  assert.equal(store.getState().diagram.nodes[0].data.label, label);
});

test("a non-rectangular shape keeps its type and connection through editing and serialization", () => {
  const star = createShape("star", "star", { x: 0, y: 0 });
  const circle = createShape("circle", "circle", { x: 350, y: 0 });
  const store = createEditorStore(createDiagram("drawing"), () => {});
  const { dispatch, undo, redo } = store.getState();
  dispatch({ type: "addElements", nodes: [star, circle], edges: [] });
  const edge: DiagramEdge = {
    id: "wire",
    source: { kind: "attached", nodeId: star.id, portId: "right" },
    target: { kind: "attached", nodeId: circle.id, portId: "left" },
    route: { mode: "auto", kind: "orthogonal" },
    style: {},
    avoidObstacles: true,
  };
  const nodes = new Map([[star.id, star], [circle.id, circle]]);
  assert(resolveEdgeSegments(edge, nodes)?.length);
  dispatch({ type: "connectPorts", edge });
  const saved = diagramSchema.parse(JSON.parse(JSON.stringify(store.getState().diagram)));
  assert.deepEqual(saved.nodes.map(({ type }) => type), ["star", "circle"]);
  assert.equal(saved.edges.length, 1);
  assert.deepEqual(getEdgeSegments(saved.edges[0], nodes)[0].start, resolvePerimeterAnchor(star, star.ports[1]).point);
  const fragment = { nodes: saved.nodes, edges: saved.edges };
  assert.deepEqual(parseFragment(serializeFragment(fragment)), fragment);
  undo();
  assert.equal(store.getState().diagram.edges.length, 0);
  redo();
  assert.equal(store.getState().diagram.edges.length, 1);
});
