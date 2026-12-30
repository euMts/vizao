import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { createDiagram, createRectangle, createShape, diagramSchema, type Diagram, type DiagramEdge, type DiagramNode, type Point } from "@/modules/diagram/domain/schema";
import { connectionDropCommand, resolveConnectionDrag } from "@/modules/diagram/editor/connection-drag";
import { adaptEdges } from "@/modules/diagram/editor/flow-edge-adapter";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { createRouteIndex, type RouteIndex } from "@/modules/diagram/geometry/route-index";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";

const route = { mode: "auto", kind: "orthogonal" } as const;

function apply(diagram: Diagram, command: DiagramCommand) {
  const result = editDiagram(diagram, command);
  if (!result.ok) assert.fail(result.message);
  return result.diagram;
}

function nodesOf(diagram: Diagram) {
  return new Map(diagram.nodes.map((node) => [node.id, node]));
}

function edgesOf(diagram: Diagram) {
  return new Map(diagram.edges.map((edge) => [edge.id, edge]));
}

function readAll(index: RouteIndex, diagram: Diagram) {
  index.bind(diagram.id);
  const nodes = nodesOf(diagram);
  const edges = edgesOf(diagram);
  return diagram.edges.map((edge) => ({ id: edge.id, segments: index.read(edge, nodes, edges) }));
}

function reference(diagram: Diagram) {
  const nodes = nodesOf(diagram);
  const edges = edgesOf(diagram);
  return diagram.edges.map((edge) => ({ id: edge.id, segments: getEdgeSegments(edge, nodes, edges) }));
}

function assertMatches(index: RouteIndex, diagram: Diagram) {
  assert.deepEqual(readAll(index, diagram), reference(diagram));
}

function rectangle(id: string, x: number, y: number, width = 40, height = 40) {
  return { ...createRectangle(id, { x, y }), size: { width, height } };
}

function orthogonal(id: string, source: string, target: string, manual?: Point[]): DiagramEdge {
  return {
    id,
    source: { kind: "attached", nodeId: source, portId: "right" },
    target: { kind: "attached", nodeId: target, portId: "left" },
    route: manual ? { mode: "manual", kind: "orthogonal", waypoints: manual } : route,
    avoidObstacles: true,
    style: {},
  };
}

function diagram(id: string, nodes: DiagramNode[], edges: DiagramEdge[]) {
  return diagramSchema.parse({ ...createDiagram(id), nodes, edges });
}

function move(diagram: Diagram, id: string, position: Point) {
  return apply(diagram, { type: "moveNodes", positions: [{ id, position }] });
}

test("reuses routes when only object identity, selection, color, or label changes", () => {
  const source = rectangle("source", 0, 0);
  const target = rectangle("target", 220, 40);
  const obstacle = rectangle("obstacle", 90, 20, 30, 80);
  const edge = orthogonal("link", "source", "target");
  let current = diagram("visual", [source, target, obstacle], [edge]);
  const index = createRouteIndex();
  assertMatches(index, current);
  assert.ok(index.takeCalculations() >= 1);
  assertMatches(index, diagramSchema.parse(structuredClone(current)));
  assert.equal(index.takeCalculations(), 0);

  const nodes = nodesOf(current);
  const edges = edgesOf(current);
  adaptEdges(edges, nodes, new Set(), new Set(), index);
  assert.equal(index.takeCalculations(), 0);
  const selected = adaptEdges(edges, new Map(nodes), new Set([edge.id]), new Set(), index);
  assert.equal(index.takeCalculations(), 0);
  assert.equal(selected.edges[0]?.selected, true);
  assert.deepEqual(selected.edges[0]?.data?.segments, getEdgeSegments(edge, nodes, edges));

  current = apply(current, { type: "styleNode", id: source.id, style: { fill: "#123456" } });
  current = apply(current, { type: "updateNode", id: source.id, label: "Database", style: current.nodes[0].style });
  current = apply(current, { type: "styleEdge", id: edge.id, style: { stroke: "#225533", lineStyle: "dashed" } });
  current = apply(current, { type: "reorderNodes", ids: [target.id], operation: "front" });
  current = apply(current, { type: "rename", name: "Renamed" });
  assertMatches(index, current);
  assert.equal(index.takeCalculations(), 0);
});

test("matches the full router for moves, obstacles, resize, rotation, and a shorter corridor", () => {
  const left = rectangle("left", 0, 100);
  const right = rectangle("right", 420, 100);
  const wall = rectangle("wall", 200, 20, 36, 200);
  const cap = rectangle("cap", 80, -16, 80, 36);
  const bystander = rectangle("bystander", 800, 800, 30, 30);
  const edge = orthogonal("link", "left", "right");
  let current = diagram("corridor", [left, right, wall, cap, bystander], [edge]);
  const index = createRouteIndex();
  assertMatches(index, current);
  index.takeCalculations();

  const blocked = reference(current)[0]?.segments ?? [];
  current = move(current, cap.id, { x: 900, y: 900 });
  assertMatches(index, current);
  const opened = reference(current)[0]?.segments ?? [];
  assert.notDeepEqual(opened, blocked);
  assert.equal(index.takeCalculations(), 1);

  current = move(current, bystander.id, { x: 120, y: -8 });
  assertMatches(index, current);
  assert.ok(index.takeCalculations() >= 1);
  current = move(current, bystander.id, { x: 800, y: 800 });
  assertMatches(index, current);

  current = apply(current, { type: "resizeNode", id: wall.id, size: { width: 50, height: 240 }, position: { x: 190, y: 0 } });
  assertMatches(index, current);
  assert.ok(index.takeCalculations() >= 1);
  current = apply(current, { type: "rotateNode", id: wall.id, rotation: 20 });
  assertMatches(index, current);
  assert.ok(index.takeCalculations() >= 1);

  const manual = diagram("manual", [left, right, wall], [orthogonal("pinned", "left", "right", [{ x: 120, y: 240 }])]);
  const manualIndex = createRouteIndex();
  assertMatches(manualIndex, manual);
  manualIndex.takeCalculations();
  const shifted = move(manual, left.id, { x: 16, y: 120 });
  assert.deepEqual(shifted.edges[0]?.route, manual.edges[0]?.route);
  assertMatches(manualIndex, shifted);
  assert.equal(manualIndex.takeCalculations(), 1);
});

test("matches the full router across structure, visibility, groups, containers, and history", () => {
  const left = rectangle("left", 0, 80);
  const right = rectangle("right", 280, 80);
  const obstacle = rectangle("obstacle", 120, 70, 28, 70);
  const frame = createShape("container.vpc", "frame", { x: 0, y: 0 });
  const nested = createShape("container.subnet", "nested", { x: 20, y: 70 });
  const inner = { ...rectangle("inner", 40, 120), parentId: nested.id };
  const outside = rectangle("outside", 640, 140);
  let current = diagram("structure", [left, right, obstacle, frame, nested, inner, outside], [
    orthogonal("cross", "left", "right"),
    orthogonal("span", "inner", "outside"),
    {
      id: "inside",
      source: { kind: "attached", nodeId: inner.id, portId: "right" },
      target: { kind: "attached", nodeId: nested.id, side: "right", offset: 0.5 },
      route, avoidObstacles: true, style: {},
    },
  ]);
  const index = createRouteIndex();
  assertMatches(index, current);
  index.takeCalculations();

  current = apply(current, { type: "setHidden", ids: [obstacle.id], hidden: true });
  assertMatches(index, current);
  assert.ok(index.takeCalculations() >= 1);
  current = apply(current, { type: "setHidden", ids: [obstacle.id], hidden: false });
  assertMatches(index, current);

  current = apply(current, { type: "removeElements", nodeIds: [obstacle.id], edgeIds: [] });
  assertMatches(index, current);
  const restored = rectangle("obstacle", 120, 70, 28, 70);
  current = apply(current, { type: "addNode", node: restored });
  assertMatches(index, current);

  index.takeCalculations();
  current = apply(current, { type: "groupNodes", ids: [left.id, right.id], groupId: "pair" });
  assertMatches(index, current);
  assert.equal(index.takeCalculations(), 0);
  current = apply(current, { type: "setHidden", ids: [left.id], hidden: true });
  assertMatches(index, current);
  current = apply(current, { type: "setHidden", ids: [left.id], hidden: false });
  assertMatches(index, current);
  current = apply(current, { type: "ungroupNodes", ids: [left.id, right.id] });
  assertMatches(index, current);

  current = apply(current, { type: "setParent", ids: [inner.id], parentId: frame.id });
  assertMatches(index, current);
  current = move(current, frame.id, { x: 30, y: 16 });
  assertMatches(index, current);
  current = apply(current, { type: "setParent", ids: [inner.id], parentId: null });
  assertMatches(index, current);

  index.takeCalculations();
  current = apply(current, { type: "reverseEdge", id: "cross" });
  assertMatches(index, current);
  const reversed = index.takeCalculations();
  assert.ok(reversed >= 1 && reversed < current.edges.length);
  const reconnect: DiagramCommand = {
    type: "reconnectEdge", id: "cross", side: "target",
    endpoint: { kind: "attached", nodeId: right.id, side: "right", offset: 0.25 },
  };
  // The nested title band covers this card, so no route can reach its ports until the band moves away.
  assert.equal(editDiagram(current, reconnect).ok, false);
  current = move(current, nested.id, { x: 20, y: 200 });
  assertMatches(index, current);
  current = apply(current, reconnect);
  assertMatches(index, current);
  const trunk: DiagramEdge = {
    id: "trunk",
    source: { kind: "free", point: { x: 0, y: 520 } },
    target: { kind: "free", point: { x: 200, y: 520 } },
    route, style: {},
  };
  current = apply(current, { type: "connectPorts", edge: trunk });
  assertMatches(index, current);
  const branch: DiagramEdge = {
    id: "branch",
    source: trunk.source,
    target: { kind: "free", point: { x: 40, y: 600 } },
    route, branch: { edgeId: trunk.id, offset: 0.5 }, style: {},
  };
  const branchDraft = resolveConnectionDrag(
    { kind: "create", edge: branch, side: "target" }, nodesOf(current), { x: 40, y: 600 }, 28, 12, edgesOf(current),
  );
  const branchCommand = connectionDropCommand(branch, branchDraft);
  assert(branchCommand);
  current = apply(current, branchCommand);
  assertMatches(index, current);
  current = move(current, right.id, { x: 320, y: 48 });
  assertMatches(index, current);

  const pasted = rectangle("pasted", 1400, 1400);
  const pastedEdge = orthogonal("pasted-edge", "pasted", "outside");
  current = apply(current, { type: "addElements", nodes: [pasted], edges: [pastedEdge] });
  const beforePaste = index.takeCalculations();
  assertMatches(index, current);
  const pasteCalculations = index.takeCalculations();
  assert.ok(pasteCalculations > 0 && pasteCalculations < current.edges.length);
  assert.ok(beforePaste >= 0);

  const store = createEditorStore(current, () => {});
  store.getState().dispatch({ type: "moveNodes", positions: [{ id: left.id, position: { x: 24, y: 96 } }] });
  assertMatches(index, store.getState().diagram);
  store.getState().undo();
  assertMatches(index, store.getState().diagram);
  store.getState().redo();
  assertMatches(index, store.getState().diagram);

  const other = diagram("other", [rectangle("left", 10, 10), rectangle("right", 180, 30)], [orthogonal("cross", "left", "right")]);
  index.takeCalculations();
  assertMatches(index, other);
  assert.equal(index.takeCalculations(), other.edges.length);
  index.clear();
  assertMatches(index, current);
  assert.equal(index.takeCalculations(), current.edges.length);
});

test("preview geometry stays equivalent and cancel restores the committed routes", () => {
  const left = rectangle("left", 0, 40);
  const right = rectangle("right", 240, 40);
  const wall = rectangle("wall", 100, 20, 24, 80);
  const current = diagram("preview", [left, right, wall], [orthogonal("link", "left", "right", [{ x: 80, y: 160 }])]);
  const index = createRouteIndex();
  assertMatches(index, current);
  index.takeCalculations();
  const preview = diagramSchema.parse({
    ...current,
    nodes: current.nodes.map((node) => node.id === wall.id ? { ...node, position: { x: 130, y: 36 }, rotation: 15 } : node),
  });
  assert.deepEqual(preview.edges[0]?.route, current.edges[0]?.route);
  assertMatches(index, preview);
  assert.ok(index.takeCalculations() >= 1);
  const committed = move(preview, wall.id, { x: 130, y: 36 });
  const rotated = apply(committed, { type: "rotateNode", id: wall.id, rotation: 15 });
  assertMatches(index, rotated);
  assert.equal(index.takeCalculations(), 0);
  assertMatches(index, current);
});

test("defers obstacle previews and keeps endpoints attached", () => {
  const left = rectangle("left", 0, 100);
  const right = rectangle("right", 420, 100);
  const wall = rectangle("wall", 900, 900, 36, 200);
  const edge = orthogonal("link", "left", "right");
  const current = diagram("defer", [left, right, wall], [edge]);
  const index = createRouteIndex();
  assertMatches(index, current);
  const committed = reference(current);
  index.takeCalculations();
  index.setPreview(new Set([wall.id]));
  const preview = diagram("defer", [left, right, { ...wall, position: { x: 200, y: 20 } }], [edge]);
  assert.deepEqual(readAll(index, preview), committed);
  assert.equal(index.takeCalculations(), 0);
  assert.equal(index.isProvisional("link"), true);
  assert.notDeepEqual(reference(preview), committed);
  const flow = adaptEdges(edgesOf(preview), nodesOf(preview), new Set(), new Set(), index);
  assert.equal(flow.edges[0]?.data?.preview, true);
  index.setPreview(new Set());
  assertMatches(index, preview);
  assert.equal(index.isProvisional("link"), false);
  assert.equal(index.takeCalculations(), 1);

  index.setPreview(new Set([left.id]));
  const dragged = diagram("defer", [{ ...left, position: { x: 30, y: 120 } }, ...preview.nodes.slice(1)], preview.edges);
  assertMatches(index, dragged);
  assert.equal(index.isProvisional("link"), false);
  assert.equal(index.takeCalculations(), 1);
  index.setPreview(new Set());
  assertMatches(index, preview);
});

test("drag frames recalculate affected routes instead of every route", () => {
  for (const count of [50, 200, 500]) {
    const columns = Math.ceil(Math.sqrt(count));
    const types = ["rectangle", "text", "technology.postgresql", "technology.kafka", "aws.lambda", "aws.s3", "container.vpc"] as const;
    const nodes: DiagramNode[] = [];
    const edges: DiagramEdge[] = [];
    for (let index = 0; index < count; index += 1) {
      const type = types[index % types.length];
      const position = { x: (index % columns) * 220, y: Math.floor(index / columns) * 160 };
      nodes.push(type === "rectangle" ? createRectangle(`n${index}`, position) : createShape(type, `n${index}`, position));
      if (index > 0 && index % 2 === 0) {
        const manual = index % 10 === 0;
        edges.push({
          id: `e${index}`,
          source: { kind: "attached", nodeId: `n${index - 1}`, portId: "right" },
          target: { kind: "attached", nodeId: `n${index}`, portId: "left" },
          route: manual ? { mode: "manual", kind: "orthogonal", waypoints: [{ x: position.x - 30, y: position.y + 70 }] } : route,
          avoidObstacles: true,
          style: {},
        });
      }
    }
    const seed = 1;
    let current = diagram(`scale-${count}-seed-${seed}`, nodes, edges);
    const index = createRouteIndex();
    assertMatches(index, current);
    index.takeCalculations();
    assertMatches(index, diagramSchema.parse(structuredClone(current)));
    assert.equal(index.takeCalculations(), 0);
    const moving = current.nodes[Math.floor(count / 2)];
    let peak = 0;
    for (let step = 1; step <= 5; step += 1) {
      current = move(current, moving.id, { x: moving.position.x + step * 8, y: moving.position.y - step * 5 });
      assertMatches(index, current);
      peak = Math.max(peak, index.takeCalculations());
    }
    assert.ok(peak < current.edges.length, `${count} nodes recalculated ${peak} of ${current.edges.length} routes in one frame`);
    const unrelated = current.nodes[0];
    current = apply(current, { type: "styleNode", id: unrelated.id, style: { fill: "#abcdef" } });
    assertMatches(index, current);
    assert.equal(index.takeCalculations(), 0);
  }
});
