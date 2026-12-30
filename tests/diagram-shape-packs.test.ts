import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import manifest from "@/modules/diagram/assets/shape-packs/manifest.json";
import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import { cloneFragment, getFragment, parseFragment, serializeFragment } from "@/modules/diagram/domain/fragments";
import {
  createDiagram, createShape, diagramSchema, isUnknownShapeError, type Diagram, type DiagramEdge,
} from "@/modules/diagram/domain/schema";
import { registerShapePacks, searchShapeLibrary, shapeIds, shapePacks, shapes } from "@/modules/diagram/domain/shapes";
import { ShapeAsset, ShapeAssets } from "@/modules/diagram/editor/shape-asset";
import { cardControls } from "@/modules/diagram/editor/selection-properties";
import { createEditorStore } from "@/modules/diagram/editor/store";
import { connectionDropCommand, resolveConnectionDrag } from "@/modules/diagram/editor/connection-drag";
import { analyzeDiagram } from "@/modules/diagram/geometry/analysis";
import { pickBranchReference } from "@/modules/diagram/geometry/branch-routes";
import { resolvePerimeterAnchor } from "@/modules/diagram/geometry/primitives";
import { resizeFromGrip } from "@/modules/diagram/geometry/resize";
import { getEdgeSegments, resolveEndpoint } from "@/modules/diagram/geometry/routes";

const assets = new Set(Object.keys(manifest));
const assetDirectory = new URL("../modules/diagram/assets/shape-packs/", import.meta.url);
const orthogonal = { mode: "auto", kind: "orthogonal" } as const;
const port = (nodeId: string, portId: string) => ({ kind: "attached" as const, nodeId, portId });
const free = (x: number, y: number) => ({ kind: "free" as const, point: { x, y } });
const nodesById = (diagram: Diagram) => new Map(diagram.nodes.map((node) => [node.id, node]));
const edgesById = (diagram: Diagram) => new Map(diagram.edges.map((edge) => [edge.id, edge]));

function apply(diagram: Diagram, command: DiagramCommand) {
  const result = editDiagram(diagram, command);
  if (!result.ok) assert.fail(result.message);
  return result.diagram;
}

test("the registry checks unique IDs and matches licensed, local SVGs", () => {
  assert.deepEqual(Object.keys(registerShapePacks(shapePacks, assets)), shapeIds);
  const first = shapePacks[0];
  assert.throws(() => registerShapePacks([first, first]), /Duplicate shape pack/);
  assert.throws(() => registerShapePacks([first, { ...first, id: "other" }]), /Duplicate shape ID: square/);
  assert.throws(() => registerShapePacks(shapePacks, new Set()), /Missing asset/);

  const references = new Set(shapeIds.flatMap((id) => shapes[id].asset ?? []));
  assert.deepEqual(references, assets);
  const files = readdirSync(assetDirectory, { encoding: "utf8", recursive: true }).filter((file) => file.endsWith(".svg"));
  assert.deepEqual(new Set(files), assets);
  const content = new Set<string>();
  for (const [file, attribution] of Object.entries(manifest)) {
    assert(attribution.source && attribution.version && attribution.license && attribution.attribution && attribution.restrictions);
    if ("url" in attribution) assert.equal(new URL(attribution.url).protocol, "https:");
    else assert.equal(attribution.source, "Vizao");
    if ("notice" in attribution) assert(readFileSync(new URL(attribution.notice, assetDirectory)).length);
    const svg = readFileSync(new URL(file, assetDirectory), "utf8");
    assert.match(svg, /^<svg\b[^>]*\bviewBox="[^"]+"/);
    assert.doesNotMatch(svg, /<\s*(script|foreignObject|iframe|image|audio|video|animate\w*|set|style)\b|<!|\son\w+=|javascript:|\s(?:xlink:)?href="(?!#)|url\((?!#)/i, file);
    assert(!content.has(svg), `Duplicate asset ${join("shape-packs", file)}`);
    content.add(svg);
  }
});

test("the sidebar groups available packs and searches names, categories, descriptions, vendors and tags", () => {
  const groups = searchShapeLibrary("");
  assert.deepEqual(groups.slice(0, 2).map(({ id }) => id), ["basic", "flowchart"]);
  assert(!groups.some(({ id }) => id === "text"));
  const aws = groups.find(({ id }) => id === "aws");
  assert(aws);
  assert.equal(aws.groups.length, 7);
  assert.equal(aws.groups.flatMap(({ items }) => items).length, 27);
  const matches = (query: string) => searchShapeLibrary(query).flatMap(({ groups }) => groups.flatMap(({ items }) => items));
  for (const query of ["S3", "AWS", "storage", "object storage", "aWs BUCket", "backups"]) {
    assert(matches(query).includes("aws.s3"), query);
  }
  assert.equal(matches("Redis")[0], "technology.redis");
  assert.equal(matches("MongoDB")[0], "technology.mongodb");
  assert.ok(matches("NoSQL document database").includes("technology.mongodb"));
  assert.equal(matches("Amazon ElastiCache")[0], "aws.elasticache");
  assert.deepEqual(matches("Postgres persistence"), ["technology.postgresql", "aws.aurora"]);
  assert.deepEqual(matches("streaming distributed log"), ["technology.kafka"]);
  assert.deepEqual(matches("rabbitmq amqp"), ["technology.rabbitmq"]);
  assert.deepEqual(matches("unavailable category"), []);
});

test("the Kubernetes SVG keeps its official blue and white after stylesheet removal", () => {
  const svg = readFileSync(new URL("infrastructure-devops/kubernetes.svg", assetDirectory), "utf8");
  assert.equal(svg.match(/<path\b[^>]*\bfill="#326ce5"/g)?.length, 2);
  assert.equal(svg.match(/<path\b[^>]*\bfill="#fff"/g)?.length, 2);
});

test("the RabbitMQ element keeps its ID and uses a generic rabbit icon", () => {
  const rabbit = createShape("technology.rabbitmq", "broker", { x: 10, y: 20 });
  const savedCard = { ...rabbit, size: { width: 45, height: 30 }, style: { fill: "#ffffff", verticalAlign: "top" as const } };
  const diagram = { ...createDiagram("rabbitmq"), nodes: [savedCard] };
  const svg = readFileSync(new URL("messaging-streaming/rabbitmq.svg", assetDirectory), "utf8");
  assert.equal(shapes[rabbit.type].name, "RabbitMQ");
  assert.equal(shapes[rabbit.type].asset, "messaging-streaming/rabbitmq.svg");
  assert.equal(manifest["messaging-streaming/rabbitmq.svg"].source, "Lucide");
  assert.match(svg, /stroke="#FF6600"/);
  assert.doesNotMatch(svg, /<script|foreignObject|@import|url\(/i);
  assert.deepEqual(diagramSchema.parse(diagram).nodes[0], savedCard);
});

test("the Redis icon is red and ElastiCache retains its own registered artwork", () => {
  const redis = createShape("technology.redis", "redis", { x: 10, y: 20 });
  const elasticache = createShape("aws.elasticache", "elasticache", { x: 200, y: 20 });
  elasticache.style = { textColor: "#123456" };
  assert.equal(redis.data.label, "Redis");
  assert.equal(shapes[redis.type].asset, "databases-storage/redis.svg");
  assert.match(readFileSync(new URL("databases-storage/redis.svg", assetDirectory), "utf8"), /stroke="#DC382D"/);
  assert.equal(manifest["databases-storage/redis.svg"].license, "MIT");
  assert.equal(shapes[elasticache.type].asset, "aws/elasticache.svg");
  assert.deepEqual(diagramSchema.parse({ ...createDiagram("redis-registry"), nodes: [redis, elasticache] }).nodes, [redis, elasticache]);
});

test("MongoDB uses the registered document database icon and shared ports", () => {
  const mongo = createShape("technology.mongodb", "mongo", { x: 10, y: 20 });
  assert.equal(mongo.data.label, "MongoDB");
  assert.equal(shapes[mongo.type].asset, "databases-storage/mongodb.svg");
  assert.equal(shapes[mongo.type].renderer, "icon");
  assert.equal(manifest["databases-storage/mongodb.svg"].license, "MIT");
  assert.equal(mongo.ports.length, 4);
  assert.deepEqual(diagramSchema.parse({ ...createDiagram("mongo-registry"), nodes: [mongo] }).nodes, [mongo]);
});

test("the shared icon renderer fits a trusted SVG inside any node box without injecting markup", () => {
  const asset = "databases-storage/postgresql.svg";
  const src = `data:image/svg+xml;base64,${readFileSync(new URL(asset, assetDirectory)).toString("base64")}`;
  const markup = renderToStaticMarkup(createElement(ShapeAssets.Provider, { value: { [asset]: src } },
    createElement(ShapeAsset, { asset })));
  assert.match(markup, /<img/);
  assert.match(markup, /object-fit:contain/);
  assert(markup.includes(src));
  assert.doesNotMatch(markup, /<svg|srcSet=/i);
  assert.equal(renderToStaticMarkup(createElement(ShapeAsset, { asset })), "");
});

test("icon labels, capabilities, resizing, clipboard clones, and history use ordinary diagram nodes", () => {
  const icon = createShape("aws.lambda", "lambda", { x: 40, y: 60 });
  const store = createEditorStore(createDiagram("icons"), () => {});
  const { dispatch, undo, redo, selectOnly } = store.getState();
  assert.equal(icon.data.label, "AWS Lambda");
  assert.equal(icon.ports.length, 4);
  assert.deepEqual(cardControls(icon, dispatch).flat().map(({ id }) => id), ["horizontal", "font", "text", "card"]);

  dispatch({ type: "addNode", node: icon });
  selectOnly([icon.id]);
  assert(store.getState().selection.has(icon.id));
  assert.equal(editDiagram(store.getState().diagram, { type: "styleNode", id: icon.id, style: { fill: "#FFFFFF" } }).ok, false);
  dispatch({ type: "updateNode", id: icon.id, label: "Process events", style: { fontSize: 19, textColor: "#12395d" } });
  const labeled = store.getState().diagram.nodes[0];
  assert.equal(labeled.size.width, icon.size.width);
  assert(labeled.size.height > icon.size.height, "the card grows to fit its wrapped label");
  const change = resizeFromGrip(labeled, { x: 1, y: 0 }, { x: 68, y: 0 }, false);
  dispatch({ type: "resizeNode", id: icon.id, ...change });
  dispatch({ type: "moveNodes", positions: [{ id: icon.id, position: { x: 150, y: 80 } }] });
  let current = store.getState().diagram;
  assert.deepEqual(current.nodes[0].position, { x: 150, y: 80 });
  assert.equal(current.nodes[0].size.height, labeled.size.height);
  assert.equal(current.nodes[0].size.width, icon.size.width + 68);
  assert.equal(current.nodes[0].style.fontSize, 19);
  assert.deepEqual(diagramSchema.parse(JSON.parse(JSON.stringify(current))), current);
  const fragment = parseFragment(serializeFragment(getFragment(current, store.getState().selection)));
  assert(fragment);
  const clone = cloneFragment(fragment, current, () => "cloned");
  assert.equal(clone.nodes[0].type, icon.type);
  assert.equal(clone.nodes[0].data.label, "Process events");

  undo();
  undo();
  assert.deepEqual(store.getState().diagram.nodes[0], labeled);
  redo();
  redo();
  assert.deepEqual(store.getState().diagram, current);
  dispatch({ type: "updateNode", id: icon.id, label: "", style: current.nodes[0].style });
  current = store.getState().diagram;
  assert.equal(current.nodes[0].data.label, "");
  assert.equal(current.nodes[0].type, "aws.lambda");
});

test("icon endpoints snap, follow edits, reconnect and branch through the shared router", () => {
  const icon = createShape("aws.s3", "bucket", { x: 30, y: 80 });
  const shape = createShape("rectangle", "card", { x: 450, y: 80 });
  const note = { ...createShape("text", "note", { x: 250, y: 290 }), size: { width: 100, height: 40 },
    data: { label: "Storage note", metadata: {} }, textLayout: { width: "manual", height: "manual" } as const };
  let diagram = { ...createDiagram("routing"), nodes: [icon, shape, note] };
  const anchor = resolvePerimeterAnchor(icon, icon.ports[1]).point;
  const side = { kind: "attached", nodeId: icon.id, side: "right", offset: .72 } as const;
  const draft: DiagramEdge = { id: "wire", source: side,
    target: free(448, 120), route: orthogonal, avoidObstacles: true, style: {} };
  const preview = resolveConnectionDrag({ kind: "create", edge: draft, side: "target" },
    nodesById(diagram), { x: 448, y: 120 }, 28, 12);
  assert.deepEqual(preview.snapped, port(shape.id, "left"));
  const connect = connectionDropCommand(draft, preview);
  assert(connect);
  diagram = apply(diagram, connect);
  const start = preview.segments?.[0].start;
  assert(start && start.x === anchor.x && start.y !== anchor.y);
  diagram = apply(diagram, { type: "resizeNode", id: icon.id, size: { width: 154, height: 100 } });
  diagram = apply(diagram, { type: "moveNodes", positions: [{ id: icon.id, position: { x: 40, y: 65 } }] });
  const [wire] = diagram.edges;
  assert.deepEqual(wire.source, side);
  const segments = getEdgeSegments(wire, nodesById(diagram), edgesById(diagram));
  assert.deepEqual(segments[0].start, resolveEndpoint(side, nodesById(diagram))?.point);
  assert.notDeepEqual(segments[0].start, start);

  const longest = segments.reduce((a, b) => Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y) >
    Math.hypot(b.end.x - b.start.x, b.end.y - b.start.y) ? a : b);
  const middle = { x: (longest.start.x + longest.end.x) / 2, y: (longest.start.y + longest.end.y) / 2 };
  const branchRef = pickBranchReference(wire, segments, middle, 10);
  assert(branchRef);
  const branch: DiagramEdge = { id: "branch", source: free(middle.x, middle.y), target: port(note.id, "top"),
    route: orthogonal, branch: branchRef, avoidObstacles: true, style: {} };
  diagram = apply(diagram, { type: "connectPorts", edge: branch });
  const cache = createShape("aws.elasticache", "cache", { x: 370, y: 310 });
  diagram = apply(diagram, { type: "addNode", node: cache });
  diagram = apply(diagram, { type: "reconnectEdge", id: branch.id, side: "target", endpoint: port(cache.id, "top") });
  assert.deepEqual(diagram.edges[1].target, port(cache.id, "top"));
  assert.equal(diagram.edges[1].branch?.edgeId, wire.id);
  diagram = apply(diagram, { type: "reverseEdge", id: wire.id });
  assert.equal(diagram.edges[0].routingReversed, true);
  diagram = diagramSchema.parse(JSON.parse(JSON.stringify(diagram)));
  assert.equal(diagram.edges.length, 2);
  diagram = apply(diagram, { type: "removeElements", nodeIds: [icon.id], edgeIds: [] });
  assert.deepEqual(diagram.edges, []);
});

test("icon bounds participate in obstacle routing and diagnostics", () => {
  const icon = createShape("technology.postgresql", "database", { x: 125, y: 15 });
  const edge: DiagramEdge = { id: "route", source: free(20, 55), target: free(400, 55), route: orthogonal,
    avoidObstacles: true, style: {} };
  const diagram = { ...createDiagram("obstacle"), nodes: [icon], edges: [edge] };
  const segments = getEdgeSegments(edge, nodesById(diagram));
  assert(segments.length > 1);
  assert(segments.every(({ start, end }) => start.x === end.x || start.y === end.y));
  assert(!analyzeDiagram(diagram).some(({ kind }) => kind === "edge-node-intersection"));
  const direct = { ...edge, avoidObstacles: undefined };
  assert(analyzeDiagram({ ...diagram, edges: [direct] }).some(({ kind }) => kind === "edge-node-intersection"));
});

test("legacy IDs remain valid and unavailable shapes reject the entire document or clipboard fragment", () => {
  const diagram = createDiagram("legacy");
  const card = createShape("server", "server", { x: 0, y: 0 });
  const wire = { id: "link", source: { nodeId: card.id, portId: "right" }, target: free(200, 44), route: orthogonal, style: {} };
  assert.equal(diagramSchema.parse({ ...diagram, schemaVersion: 1, nodes: [card], edges: [wire] }).edges[0].source.kind, "attached");
  const unavailable = { ...card, type: "future.service" };
  const result = diagramSchema.safeParse({ ...diagram, nodes: [unavailable], edges: [wire] });
  assert(!result.success && isUnknownShapeError(result.error));
  let warned = false;
  const paste = parseFragment(JSON.stringify({ format: "vizao/1", nodes: [unavailable], edges: [wire] }), () => { warned = true; });
  assert.equal(paste, undefined);
  assert.equal(warned, true);
});
