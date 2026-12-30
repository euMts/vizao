import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { cloneFragment, getFragment, parseFragment, serializeFragment } from "@/modules/diagram/domain/fragments";
import {
  createDiagram, createShape, diagramSchema, type Diagram, type DiagramEdge, type DiagramNode, type Point,
} from "@/modules/diagram/domain/schema";
import { connectionDropCommand, resolveConnectionDrag } from "@/modules/diagram/editor/connection-drag";
import { controlMetrics } from "@/modules/diagram/editor/control-metrics";
import { adaptEdges } from "@/modules/diagram/editor/flow-edge-adapter";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { analyzeDiagram } from "@/modules/diagram/geometry/analysis";
import { pickBranchReference } from "@/modules/diagram/geometry/branch-routes";
import { connectionSlot } from "@/modules/diagram/geometry/connection-slots";
import { distanceToSegment, resolvePerimeterAnchor } from "@/modules/diagram/geometry/primitives";
import { getEdgeSegments, resolveEndpoint } from "@/modules/diagram/geometry/routes";

function caption(id: string, x: number, y: number): DiagramNode {
  return {
    ...createShape("text", id, { x, y }), size: { width: 100, height: 60 },
    textLayout: { width: "manual", height: "manual" },
    data: { label: "First line\nSecond line", metadata: {} },
  };
}

const card = createShape("rectangle", "card", { x: 420, y: 0 });
const text = caption("text", 0, 0);
const other = caption("other", 420, 220);
const nodesById = (diagram: Diagram) => new Map(diagram.nodes.map((node) => [node.id, node]));
const edgesById = (diagram: Diagram) => new Map(diagram.edges.map((edge) => [edge.id, edge]));
const free = (point: Point) => ({ kind: "free" as const, point });
const port = (nodeId: string, portId: string) => ({ kind: "attached" as const, nodeId, portId });
const perimeter = (nodeId: string, side: "left" | "right", offset: number) =>
  ({ kind: "attached" as const, nodeId, side, offset });
const orthogonal = { mode: "auto", kind: "orthogonal" } as const;
const roundedTrip = (diagram: Diagram): Diagram => diagramSchema.parse(JSON.parse(JSON.stringify(diagram)));

function apply(diagram: Diagram, command: DiagramCommand) {
  const result = editDiagram(diagram, command);
  if (!result.ok) assert.fail(result.message);
  return result.diagram;
}

function assertRoute(diagram: Diagram, edge: DiagramEdge) {
  const nodes = nodesById(diagram);
  const edges = edgesById(diagram);
  const segments = getEdgeSegments(edge, nodes, edges);
  const terminal = (side: "source" | "target") => resolveEndpoint(edge[side], nodes, connectionSlot(edge, side, nodes, edges))?.point;
  assert(segments.length);
  if (!edge.branch || edge.routingReversed) assert.deepEqual(segments[0].start, terminal("source"));
  if (!edge.branch || !edge.routingReversed) assert.deepEqual(segments.at(-1)?.end, terminal("target"));
  for (const [index, segment] of segments.entries()) {
    assert(segment.start.x === segment.end.x || segment.start.y === segment.end.y);
    if (index) assert.deepEqual(segments[index - 1].end, segment.start);
  }
  const flowEdge = adaptEdges(edges, nodes, new Set(), new Set()).edges.find(({ id }) => id === edge.id);
  if (!edge.branch) assert.deepEqual(flowEdge?.data?.segments, segments);
  return segments;
}

test("text uses all four ports and the same padded drag, magnetic snap and free perimeter as shapes", () => {
  for (const magnetic of text.ports) {
    const anchor = resolvePerimeterAnchor(text, magnetic);
    const pointer = {
      x: anchor.point.x + anchor.normal.x * controlMetrics.connectionHandleOffset,
      y: anchor.point.y + anchor.normal.y * controlMetrics.connectionHandleOffset,
    };
    assert(Math.hypot(pointer.x - anchor.point.x, pointer.y - anchor.point.y) === controlMetrics.connectionHandleOffset);
    const distant = {
      x: anchor.point.x + anchor.normal.x * 140,
      y: anchor.point.y + anchor.normal.y * 140,
    };
    const edge: DiagramEdge = { id: "snap", source: free(distant), target: free(distant), route: orthogonal, style: {} };
    const snapped = resolveConnectionDrag({ kind: "create", edge, side: "target" },
      new Map([[text.id, text]]), anchor.point, 28, 12);
    assert.deepEqual(snapped.snapped, port(text.id, magnetic.id));
    assert.deepEqual(snapped.segments?.at(-1)?.end, anchor.point);
    assert.deepEqual(resolveEndpoint(port(text.id, magnetic.id), new Map([[text.id, text]]))?.point, anchor.point);
  }

  let diagram = { ...createDiagram("connections"), nodes: [text, card, other] };
  const gestures = [
    { id: "text-card", source: port(text.id, "right"), pointer: { x: 418, y: 40 }, target: port(card.id, "left") },
    { id: "card-text", source: port(card.id, "left"), pointer: { x: 102, y: 52 }, target: perimeter(text.id, "right", 52 / 60) },
    { id: "text-text", source: perimeter(text.id, "right", .25), pointer: { x: 418, y: 250 }, target: port(other.id, "left") },
  ];
  for (const { id, source, pointer, target } of gestures) {
    const edge: DiagramEdge = { id, source, target: free(pointer), route: orthogonal, avoidObstacles: true, style: {} };
    const preview = resolveConnectionDrag({ kind: "create", edge, side: "target" }, nodesById(diagram), pointer, 28, 12, edgesById(diagram));
    assert.deepEqual(preview.snapped, target);
    const command = connectionDropCommand(edge, preview);
    assert(command);
    diagram = apply(diagram, command);
    assert.deepEqual(assertRoute(diagram, diagram.edges.at(-1)!), preview.segments);
  }
  assert.equal(diagram.edges.filter((edge) => edge.source.kind === "attached" && edge.source.nodeId === text.id).length, 2);
  assert.equal(diagram.edges.filter((edge) => edge.target.kind === "attached" && edge.target.nodeId === text.id).length, 1);
  assert.deepEqual(roundedTrip(diagram), diagram);
});

test("branch, reconnect both ends, and reverse through shared previews and commands", () => {
  const parent: DiagramEdge = { id: "parent", source: free({ x: 0, y: -100 }), target: free({ x: 360, y: -100 }), route: orthogonal, style: {} };
  const label = caption("branch-text", 130, 160);
  let diagram = { ...createDiagram("branch-reconnect"), nodes: [label, card, other], edges: [parent] };
  const branchRef = pickBranchReference(parent, assertRoute(diagram, parent), { x: 180, y: -100 }, 10);
  assert(branchRef);
  const branch: DiagramEdge = {
    id: "branch", source: parent.source, target: parent.source, branch: branchRef, route: orthogonal, style: { stroke: "#123456" },
  };
  function drop(edge: DiagramEdge, kind: "create" | "reconnect", side: "source" | "target", pointer: Point, expected: DiagramEdge["target"]) {
    const preview = resolveConnectionDrag({ kind, edge, side }, nodesById(diagram), pointer, 28, 12, edgesById(diagram));
    assert.deepEqual(preview.snapped, expected);
    const command = connectionDropCommand(edge, preview);
    assert(command);
    diagram = apply(diagram, command);
    const saved = diagram.edges.find(({ id }) => id === edge.id)!;
    assert.deepEqual(assertRoute(diagram, saved), preview.segments);
    return saved;
  }
  const toText = drop(branch, "create", "target", { x: 180, y: 157 }, port(label.id, "top"));
  assert.equal(toText.branch?.edgeId, parent.id);
  const toShape = drop(toText, "reconnect", "target", { x: 500, y: -3 }, port(card.id, "top"));
  assert.deepEqual(toShape.branch, toText.branch);
  assert.deepEqual(toShape.style, toText.style);

  const wire: DiagramEdge = { id: "wire", source: port(card.id, "bottom"), target: port(other.id, "top"), route: orthogonal, style: {} };
  diagram = apply(diagram, { type: "connectPorts", edge: wire });
  const fromText = drop(wire, "reconnect", "source", { x: 232, y: 190 }, port(label.id, "right"));
  const segments = assertRoute(diagram, fromText);
  diagram = apply(diagram, { type: "reverseEdge", id: wire.id });
  const reversed = diagram.edges.find(({ id }) => id === wire.id)!;
  assert.deepEqual(reversed.target, fromText.source);
  assert.deepEqual(assertRoute(diagram, reversed), segments.toReversed().map(({ start, end }) => ({ start: end, end: start })));
  drop(reversed, "reconnect", "target", { x: 500, y: 83 }, port(card.id, "bottom"));
  assert.deepEqual(roundedTrip(diagram), diagram);
});

test("move, resize, reflow, format and fit keep relative text anchors and valid manual waypoints", () => {
  const destination = createShape("rectangle", "destination", { x: 650, y: 140 });
  const waypoint = { x: 450, y: 180 };
  const edge: DiagramEdge = {
    id: "manual", source: perimeter(text.id, "right", .7), target: port(destination.id, "left"),
    route: { mode: "manual", kind: "orthogonal", waypoints: [waypoint] }, avoidObstacles: true, style: {},
  };
  const store = createEditorStore({ ...createDiagram("text-reflow"), nodes: [text, destination], edges: [edge] }, () => {});
  const { undo, redo, dispatch } = store.getState();
  const changes: DiagramCommand[] = [
    { type: "moveNodes", positions: [{ id: text.id, position: { x: 40, y: 40 } }] },
    { type: "resizeNode", id: text.id, size: { width: 90, height: 95 } },
    { type: "fitText", id: text.id, grip: { x: 0, y: -1 } },
    { type: "updateNode", id: text.id, label: "First long line wraps around\nSecond line\nThird", style: {} },
    { type: "styleNode", id: text.id, style: { fontSize: 22 } },
    { type: "styleNode", id: text.id, style: { horizontalAlign: "right", verticalAlign: "bottom" } },
    { type: "fitText", id: text.id, grip: { x: 1, y: 1 } },
  ];
  const initial = store.getState().diagram;
  for (const change of changes) {
    const before = store.getState().diagram;
    dispatch(change);
    assert.equal(store.getState().error, null);
    const diagram = store.getState().diagram;
    assert.notEqual(diagram, before);
    assert.deepEqual(diagram.edges[0], edge);
    const node = diagram.nodes[0];
    const segments = assertRoute(diagram, edge);
    assert.deepEqual(segments[0].start, { x: node.position.x + node.size.width, y: node.position.y + .7 * node.size.height });
    assert(segments.some((segment) => distanceToSegment(waypoint, segment) < 1e-6), change.type);
    assert(!analyzeDiagram(diagram).some(({ kind }) => kind === "edge-node-intersection"));
  }
  const final = store.getState().diagram;
  for (let index = 0; index < changes.length; index++) undo();
  assert.deepEqual(store.getState().diagram, initial);
  for (let index = 0; index < changes.length; index++) redo();
  assert.deepEqual(store.getState().diagram, final);
  const reloaded = roundedTrip(final);
  assert.deepEqual(assertRoute(reloaded, reloaded.edges[0]), assertRoute(final, edge));
});

test("text is routed around and diagnosed by its bounds; clearing it deletes attached branches", () => {
  const obstacle = caption("obstacle", 160, -25);
  const edge: DiagramEdge = {
    id: "detour", source: free({ x: 0, y: 0 }), target: free({ x: 420, y: 0 }),
    route: orthogonal, style: {}, avoidObstacles: true,
  };
  const diagram = { ...createDiagram("obstacles"), nodes: [obstacle], edges: [edge] };
  assert(assertRoute(diagram, edge).length > 1);
  assert(!analyzeDiagram(diagram).some(({ kind }) => kind === "edge-node-intersection"));
  assert(analyzeDiagram({ ...diagram, edges: [{ ...edge, avoidObstacles: undefined }] })
    .some(({ kind }) => kind === "edge-node-intersection"));

  const outgoing = { ...edge, source: port(text.id, "right"), target: port(card.id, "left") };
  const child = { ...edge, id: "child", branch: { edgeId: outgoing.id, offset: .5 }, target: port(other.id, "left") };
  const attached = { ...diagram, nodes: [text, card, other], edges: [outgoing, child] };
  const store = createEditorStore(attached, () => {});
  const { dispatch, undo, redo, selectOnly } = store.getState();
  selectOnly([text.id, outgoing.id, child.id]);
  dispatch({ type: "updateNode", id: text.id, label: " \n ", style: {} });
  assert.deepEqual(store.getState().diagram.edges, []);
  assert.equal(store.getState().selection.size, 0);
  undo();
  assert.deepEqual(roundedTrip(store.getState().diagram), attached);
  redo();
  assert.deepEqual(store.getState().diagram.edges, []);
});

test("clipboard preserves text dimensions and node references; legacy text keeps its saved box", () => {
  const legacy = { ...text, textLayout: undefined };
  const edge: DiagramEdge = { id: "wire", source: port(legacy.id, "right"), target: port(card.id, "left"), route: orthogonal, style: {} };
  const diagram = roundedTrip({ ...createDiagram("clipboard"), nodes: [legacy, card], edges: [edge] });
  assert.deepEqual(diagram.nodes[0].size, legacy.size);
  const fragment = parseFragment(serializeFragment(getFragment(diagram, new Set([legacy.id, card.id]))));
  assert(fragment);
  let id = 0;
  const copy = cloneFragment(fragment, diagram, () => `copy-${++id}`);
  assert.deepEqual(copy.nodes[0].size, legacy.size);
  assert.deepEqual(copy.edges[0].source, port(copy.nodes[0].id, "right"));
  assert.deepEqual(copy.edges[0].target, port(copy.nodes[1].id, "left"));
});

test("moving a branch target into line with its parent keeps the branch on the live route", () => {
  const parent: DiagramEdge = { id: "parent", source: free({ x: 0, y: 0 }), target: free({ x: 320, y: 0 }), route: orthogonal, style: {} };
  const label = caption("branch-target", 460, 100);
  const branch: DiagramEdge = {
    id: "branch", source: free({ x: 140, y: 0 }), target: port(label.id, "left"),
    branch: { edgeId: parent.id, offset: .5 }, route: orthogonal, style: {},
  };
  const initial = { ...createDiagram("branch-move"), nodes: [label], edges: [parent, branch] };
  const moved = apply(initial, { type: "moveNodes", positions: [{ id: label.id, position: { x: 460, y: -30 } }] });
  const segments = assertRoute(moved, branch);
  assert.deepEqual(segments[0].start, { x: 160, y: 0 });
  assert.equal(segments[0].end.x, 160);
  assert(!analyzeDiagram(moved).some(({ kind }) => kind === "edge-overlap"));

  const rerouted = apply(moved, {
    type: "updateEdge", id: parent.id,
    route: { mode: "manual", kind: "polyline", waypoints: [{ x: 160, y: -80 }] },
  });
  const reloaded = roundedTrip(rerouted);
  assert.deepEqual(assertRoute(reloaded, branch)[0].start, { x: 160, y: -80 });
});

test("an overlapping obstacle cannot force a feasible existing route through its own text box", () => {
  const blocker = createShape("rectangle", "blocker", { x: -80, y: -10 });
  const edge: DiagramEdge = {
    id: "wire", source: port(text.id, "left"), target: port(card.id, "left"),
    route: orthogonal, style: {}, avoidObstacles: true,
  };
  const diagram = { ...createDiagram("blocked-text"), nodes: [text, card, blocker], edges: [edge] };
  const segments = assertRoute(diagram, edge);
  assert(segments[0].end.x < segments[0].start.x);
  const intersections = analyzeDiagram(diagram).flatMap((issue) =>
    issue.kind === "edge-node-intersection" ? [issue.nodeId] : []);
  assert.deepEqual(intersections, [blocker.id]);
});
