import assert from "node:assert/strict";
import test from "node:test";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { cloneFragment, getFragment } from "@/modules/diagram/domain/fragments";
import { containerContentBounds, expandedMovePositions, lockedDescendantMoveMessage } from "@/modules/diagram/domain/membership";
import { containerPadding } from "@/modules/diagram/domain/container-layout";
import { getNodeOrder } from "@/modules/diagram/domain/node-order";
import { createDiagram, createRectangle, createShape, diagramSchema, type Diagram, type DiagramNode } from "@/modules/diagram/domain/schema";
import { previewMove } from "@/modules/diagram/editor/drag-move";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { arrangeUnits } from "@/modules/diagram/geometry/arrange";
import { snapTranslation } from "@/modules/diagram/geometry/guides";
import { getNodeBounds } from "@/modules/diagram/geometry/primitives";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";

const edit = (diagram: Diagram, command: DiagramCommand) => {
  const result = editDiagram(diagram, command);
  assert(result.ok, result.ok ? "" : result.message);
  return result.diagram;
};

function rect(id: string, x: number, y: number, width = 40, height = 20, rotation?: number): DiagramNode {
  return { ...createRectangle(id, { x, y }), size: { width, height }, ...(rotation ? { rotation } : {}) };
}

test("alignment uses rotated bounds and one history step, and distribution keeps the outer edges fixed", () => {
  const wide = rect("wide", 0, 0, 80, 30);
  const rotated = rect("rotated", 120, 40, 40, 80, 90);
  const plain = rect("plain", 200, 10, 30, 20);
  let diagram: Diagram = { ...createDiagram("align"), nodes: [wide, rotated, plain], edges: [] };
  const before = getNodeBounds(rotated);
  diagram = edit(diagram, { type: "alignNodes", ids: ["wide", "rotated", "plain"], alignment: "left" });
  const bounds = diagram.nodes.map(getNodeBounds);
  assert.equal(bounds[0].left, bounds[1].left);
  assert.equal(bounds[1].left, bounds[2].left);
  assert.equal(getNodeBounds(diagram.nodes[1]).right - getNodeBounds(diagram.nodes[1]).left, before.right - before.left);
  assert.equal(edit(diagram, { type: "alignNodes", ids: ["wide"], alignment: "right" }), diagram);

  const spaced = { ...createDiagram("distribute"), nodes: [rect("a", 0, 0, 20, 10), rect("b", 40, 5, 20, 10), rect("c", 100, 0, 20, 10)], edges: [] };
  const distributed = edit(spaced, { type: "distributeNodes", ids: ["c", "a", "b"], axis: "horizontal" });
  const [first, middle, last] = distributed.nodes.map(getNodeBounds);
  assert.equal(first.left, 0);
  assert.equal(last.right, 120);
  assert.equal(middle.left - first.right, last.left - middle.right);
  const crowded = { ...spaced, nodes: [rect("a", 0, 0, 50, 10), rect("b", 10, 0, 50, 10), rect("c", 20, 0, 50, 10)] };
  assert.equal(edit(crowded, { type: "distributeNodes", ids: ["a", "b", "c"], axis: "horizontal" }), crowded);
  assert.equal(arrangeUnits(crowded.nodes, ["a", "b", "c"]).length, 3);
});

test("a selected container and its child move once, and groups stay one unit", () => {
  const parent = { ...createShape("container.vpc", "parent", { x: 0, y: 0 }), size: { width: 300, height: 200 } };
  const child = { ...rect("child", 40, 80), parentId: "parent" };
  const other = rect("other", 400, 0);
  const diagram = { ...createDiagram("move"), nodes: [parent, child, other], edges: [] };
  const positions = expandedMovePositions(diagram.nodes, new Map([
    ["parent", { x: 10, y: 5 }],
    ["child", { x: 50, y: 85 }],
  ]));
  assert.deepEqual(positions.get("child"), { x: 50, y: 85 });
  const moved = edit(diagram, { type: "moveNodes", positions: [{ id: "parent", position: { x: 10, y: 5 } }] });
  assert.deepEqual(moved.nodes.find(({ id }) => id === "child")?.position, { x: 50, y: 85 });
  assert.deepEqual(moved.nodes[0].position, { x: 10, y: 5 });

  const grouped = edit({ ...createDiagram("group"), nodes: [rect("a", 0, 10), rect("b", 80, 40), rect("other", 200, 0)], edges: [] },
    { type: "groupNodes", ids: ["a", "b"], groupId: "group" });
  const aligned = edit(grouped, { type: "alignNodes", ids: ["a", "other"], alignment: "top" });
  const group = aligned.nodes.filter(({ groupId }) => groupId === "group");
  assert.equal(group[1].position.y - group[0].position.y, 30);
  assert.equal(getNodeBounds(group[0]).top, getNodeBounds(aligned.nodes.find(({ id }) => id === "other")!).top);
});

test("containers keep absolute positions, reject cycles, and preserve children unless deletion is joint", () => {
  const outer = createShape("container.environment", "outer", { x: 0, y: 0 });
  const inner = createShape("container.subnet", "inner", { x: 40, y: 50 });
  const card = rect("card", 80, 140);
  const sibling = rect("sibling", 240, 140);
  const diagram = edit({ ...createDiagram("containers"), nodes: [outer, inner, card, sibling], edges: [] },
    { type: "setParent", ids: ["inner", "card", "sibling"], parentId: "outer" });
  assert.equal(diagram.nodes.find(({ id }) => id === "card")?.position.x, 80);
  assert.equal(diagramSchema.safeParse({ ...diagram, nodes: diagram.nodes.map((node) => node.id === "outer" ? { ...node, parentId: "inner" } : node) }).success, false);
  const nested = edit(diagram, { type: "setParent", ids: ["card"], parentId: "inner" });
  assert.ok(getNodeOrder(nested).indexOf("inner") < getNodeOrder(nested).indexOf("card"));
  const detached = edit(nested, { type: "removeElements", nodeIds: ["inner"], edgeIds: [] });
  assert.equal(detached.nodes.find(({ id }) => id === "card")?.parentId, "outer");
  assert.equal(detached.nodes.find(({ id }) => id === "card")?.position.y, 140);
  const rooted = edit(nested, { type: "removeElements", nodeIds: ["outer", "inner"], edgeIds: [] });
  assert.equal(rooted.nodes.find(({ id }) => id === "card")?.parentId, undefined);
  assert.equal(rooted.nodes.find(({ id }) => id === "card")?.position.x, 80);
  const removed = edit(nested, { type: "removeElements", nodeIds: ["inner", "card"], edgeIds: [] });
  assert.equal(removed.nodes.some(({ id }) => id === "card"), false);

  const inside = edit(nested, { type: "connectPorts", edge: {
    id: "inside",
    source: { kind: "attached", nodeId: "card", portId: "right" },
    target: { kind: "attached", nodeId: "sibling", portId: "left" },
    route: { mode: "auto", kind: "orthogonal" },
    avoidObstacles: true,
    style: {},
  } });
  const route = getEdgeSegments(inside.edges[0], new Map(inside.nodes.map((node) => [node.id, node])));
  assert.ok(route.length > 0);
  assert.ok(route.every((segment) => [segment.start, segment.end].every((point) =>
    point.x > outer.position.x && point.x < outer.position.x + outer.size.width &&
    point.y > outer.position.y && point.y < outer.position.y + outer.size.height)));
  const resized = edit(nested, { type: "resizeNode", id: "outer", size: { width: 600, height: 400 } });
  assert.deepEqual(resized.nodes.find(({ id }) => id === "card")?.position, card.position);
  const legacy = diagramSchema.parse({ ...createDiagram("legacy"), schemaVersion: 1, nodes: [rect("a", 0, 0), rect("b", 30, 0)] });
  assert.equal(legacy.schemaVersion, 2);
  assert.equal(legacy.nodes[0].parentId, undefined);
});

test("an interior card can reach its container perimeter without skipping other clearance", () => {
  const frame = createShape("container.environment", "frame", { x: 0, y: 0 });
  const card = { ...rect("card", 80, 160), parentId: "frame" };
  const sibling = { ...rect("sibling", 240, 160), parentId: "frame" };
  const blocker = rect("blocker", 160, 155, 30, 30);
  const outside = rect("outside", 620, 160);
  const diagram = { ...createDiagram("perimeter"), nodes: [frame, card, sibling, blocker, outside], edges: [] };
  const interior = edit(diagram, { type: "connectPorts", edge: {
    id: "in",
    source: { kind: "attached", nodeId: "card", portId: "left" },
    target: { kind: "attached", nodeId: "frame", portId: "left" },
    route: { mode: "auto", kind: "orthogonal" },
    avoidObstacles: true,
    style: {},
  } });
  const inward = getEdgeSegments(interior.edges[0], new Map(interior.nodes.map((node) => [node.id, node])));
  const end = inward.at(-1);
  assert.ok(end);
  assert.equal(end.end.x, frame.position.x);
  assert.ok(end.start.x > end.end.x);
  const around = edit(diagram, { type: "connectPorts", edge: {
    id: "around",
    source: { kind: "attached", nodeId: "card", portId: "right" },
    target: { kind: "attached", nodeId: "sibling", portId: "left" },
    route: { mode: "auto", kind: "orthogonal" },
    avoidObstacles: true,
    style: {},
  } });
  const blocked = getNodeBounds(blocker);
  const segments = getEdgeSegments(around.edges[0], new Map(around.nodes.map((node) => [node.id, node])));
  assert.ok(segments.every((segment) => {
    const minX = Math.min(segment.start.x, segment.end.x);
    const maxX = Math.max(segment.start.x, segment.end.x);
    const minY = Math.min(segment.start.y, segment.end.y);
    const maxY = Math.max(segment.start.y, segment.end.y);
    return !(maxX > blocked.left && minX < blocked.right && maxY > blocked.top && minY < blocked.bottom);
  }));
  const exterior = edit(diagram, { type: "connectPorts", edge: {
    id: "out",
    source: { kind: "attached", nodeId: "outside", portId: "left" },
    target: { kind: "attached", nodeId: "frame", portId: "right" },
    route: { mode: "auto", kind: "orthogonal" },
    avoidObstacles: true,
    style: {},
  } });
  assert.equal(getEdgeSegments(exterior.edges[0], new Map(exterior.nodes.map((node) => [node.id, node]))).at(-1)?.end.x, frame.position.x + frame.size.width);
});

test("a locked descendant blocks moving its container and explains why", () => {
  const parent = createShape("container.environment", "parent", { x: 0, y: 0 });
  const child = { ...rect("child", 80, 80), parentId: "parent", locked: true as const };
  const diagram = { ...createDiagram("locked-child"), nodes: [parent, child], edges: [] };
  const result = editDiagram(diagram, { type: "moveNodes", positions: [{ id: "parent", position: { x: 30, y: 0 } }] });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.message, lockedDescendantMoveMessage);
  assert.equal(diagram.nodes[0].position.x, 0);
  assert.equal(diagram.nodes[1].position.x, 80);
});

test("lock and visibility are inherited, and hidden endpoints stay connected without blocking routes", () => {
  const parent = createShape("container.cluster", "parent", { x: 0, y: 0 });
  const child = { ...rect("child", 40, 60), parentId: "parent" };
  const peer = rect("peer", 400, 40);
  let diagram = { ...createDiagram("presence"), nodes: [parent, child, peer], edges: [] as Diagram["edges"] };
  diagram = edit(diagram, { type: "setLocked", ids: ["parent"], locked: true });
  assert.equal(editDiagram(diagram, { type: "moveNodes", positions: [{ id: "child", position: { x: 1, y: 1 } }] }).ok, false);
  assert.equal(editDiagram(diagram, { type: "removeElements", nodeIds: ["parent"], edgeIds: [] }).ok, false);
  diagram = edit(diagram, { type: "setLocked", ids: ["child"], locked: false });
  assert.equal(diagram.nodes.every((node) => !node.locked), true);
  const moved = edit(diagram, { type: "moveNodes", positions: [{ id: "child", position: { x: 48, y: 60 } }] });
  diagram = edit(moved, { type: "setHidden", ids: ["child"], hidden: true });
  const edge = {
    id: "wire",
    source: { kind: "attached" as const, nodeId: "child", portId: "right" },
    target: { kind: "attached" as const, nodeId: "peer", portId: "left" },
    route: { mode: "auto" as const, kind: "orthogonal" as const },
    avoidObstacles: true as const,
    style: {},
  };
  const connected = edit(diagram, { type: "connectPorts", edge });
  assert.equal(connected.edges.length, 1);
  assert.ok(getEdgeSegments(connected.edges[0], new Map(connected.nodes.map((node) => [node.id, node]))).length > 0);
  const revealed = edit(connected, { type: "setHidden", ids: ["child"], hidden: false });
  assert.equal(revealed.edges[0], connected.edges[0]);
});

test("copied containers keep their tree and undo restores one arrangement", () => {
  const parent = createShape("container.vpc", "parent", { x: 0, y: 0 });
  const child = { ...rect("child", 30, 40), parentId: "parent" };
  const diagram = { ...createDiagram("copy"), nodes: [parent, child], edges: [] };
  const fragment = getFragment(diagram, new Set(["parent"]), { descendants: true });
  assert.deepEqual(fragment.nodes.map(({ id }) => id), ["parent", "child"]);
  const copy = cloneFragment(fragment, diagram, () => "copy");
  let sequence = 0;
  const cloned = cloneFragment(fragment, diagram, () => `copy-${++sequence}`);
  assert.equal(cloned.nodes[1].parentId, cloned.nodes[0].id);
  assert.equal(copy.nodes[1].parentId, copy.nodes[0].id);
  const saves: Diagram[] = [];
  const store = createEditorStore(diagram, (next) => saves.push(next));
  store.getState().dispatch({ type: "alignNodes", ids: ["parent", "child"], alignment: "left" });
  assert.equal(saves.length, 0);
  store.getState().dispatch({ type: "moveNodes", positions: [{ id: "parent", position: { x: 12, y: 0 } }] });
  store.getState().undo();
  assert.deepEqual(store.getState().diagram.nodes[0].position, parent.position);
  assert.deepEqual(store.getState().diagram.nodes[1].position, child.position);
});

test("reparenting and grouping undo in one step and keep relative visual order", () => {
  const outer = createShape("container.environment", "outer", { x: 0, y: 0 });
  const card = rect("card", 40, 40);
  const peer = rect("peer", 160, 40);
  const diagram = { ...createDiagram("order"), nodes: [outer, card, peer], edges: [] };
  const order = getNodeOrder(diagram);
  const store = createEditorStore(diagram, () => {});
  store.getState().dispatch({ type: "setParent", ids: ["card"], parentId: "outer" });
  assert.equal(store.getState().diagram.nodes.find(({ id }) => id === "card")?.parentId, "outer");
  assert.ok(getNodeOrder(store.getState().diagram).indexOf("outer") < getNodeOrder(store.getState().diagram).indexOf("card"));
  assert.deepEqual(getNodeOrder(store.getState().diagram), order);
  const groupedOrder = getNodeOrder(store.getState().diagram);
  store.getState().dispatch({ type: "groupNodes", ids: ["card", "peer"], groupId: "group" });
  assert.deepEqual(getNodeOrder(store.getState().diagram), groupedOrder);
  store.getState().undo();
  assert.equal(store.getState().diagram.nodes.every((node) => !node.groupId), true);
  store.getState().undo();
  assert.equal(store.getState().diagram.nodes.find(({ id }) => id === "card")?.parentId, undefined);
  assert.equal(store.getState().canUndo, false);
});

test("alignment snap prefers the nearer edge and can be bypassed by a zero tolerance", () => {
  const moving = { left: 0, top: 0, right: 20, bottom: 10 };
  const snapped = snapTranslation(moving, [{ left: 24, top: 0, right: 40, bottom: 10 }], 6);
  assert.equal(snapped.dx, 4);
  assert.equal(snapped.guides[0]?.kind, "edge");
  const missed = snapTranslation({ left: 1, top: 3, right: 21, bottom: 13 }, [{ left: 24, top: 0, right: 40, bottom: 10 }], 0);
  assert.equal(missed.dx, 0);
  assert.equal(missed.dy, 0);
  assert.equal(missed.guides.length, 0);
  const nodes = [rect("a", 0, 0, 20, 10), rect("b", 24, 0, 16, 10)];
  const bypassed = previewMove(nodes, new Map([["a", { x: 2, y: 0 }]]), 1, true);
  assert.equal(bypassed.guides.length, 0);
  assert.deepEqual(bypassed.positions.get("a"), { x: 2, y: 0 });
  const spaced = snapTranslation(
    { left: 32, top: 0, right: 42, bottom: 10 },
    [{ left: 0, top: 0, right: 10, bottom: 10 }, { left: 70, top: 0, right: 80, bottom: 10 }],
    4,
  );
  assert.equal(spaced.dx, 3);
  assert.ok(spaced.guides.some((guide) => guide.kind === "gap"));
});

test("wrapping a nested subtree preserves membership and fits rotated content in one command", () => {
  const container = createShape("container.subnet", "subnet", { x: 200, y: 200 });
  const leaf = { ...rect("leaf", 250, 310, 60, 30, 45), parentId: container.id };
  const peer = rect("peer", 620, 300, 80, 30, 30);
  const external = rect("external", 0, 300);
  const diagram = { ...createDiagram("wrap"), nodes: [container, leaf, peer, external] };
  const node = createShape("container.vpc", "vpc", { x: 0, y: 0 });
  const command = { type: "wrapNodes", node, ids: [container.id, leaf.id, peer.id, peer.id] } as const;
  const wrapped = edit(diagram, command);
  assert.deepEqual(wrapped, edit(diagram, command));
  assert.deepEqual(wrapped.nodes[1], leaf);
  assert.deepEqual(wrapped.nodes[3], external);
  assert.equal(wrapped.nodes[0].parentId, node.id);
  assert.equal(wrapped.nodes[2].parentId, node.id);
  assert.deepEqual(wrapped.nodes.slice(0, 4).map(({ position }) => position), diagram.nodes.map(({ position }) => position));
  const useful = containerContentBounds(wrapped.nodes[4]);
  for (const member of [container, leaf, peer]) {
    const bounds = getNodeBounds(member);
    assert.ok(bounds.left - useful.left >= containerPadding);
    assert.ok(useful.right - bounds.right >= containerPadding);
    assert.ok(bounds.top - useful.top >= containerPadding);
    assert.ok(useful.bottom - bounds.bottom >= containerPadding);
  }
  const store = createEditorStore(diagram, () => {});
  store.getState().dispatch(command);
  assert.deepEqual(store.getState().diagram, wrapped);
  store.getState().undo();
  assert.deepEqual(store.getState().diagram, diagram);
  store.getState().redo();
  assert.deepEqual(store.getState().diagram, wrapped);
  const locked = { ...diagram, nodes: [container, { ...leaf, locked: true as const }, peer, external] };
  assert.equal(editDiagram(locked, command).ok, false);
});
