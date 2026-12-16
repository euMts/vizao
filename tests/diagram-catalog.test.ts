import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveDevelopmentIdentity } from "@/modules/auth/server/access-policy";
import { copyDiagramName, duplicateDiagram } from "@/modules/diagram/domain/catalog";
import { filterDiagramsByName, sortDiagrams } from "@/modules/diagram/domain/library";
import { readStoredDiagram } from "@/modules/diagram/domain/record";
import { createDiagram, createRectangle, createShape, diagramSchema } from "@/modules/diagram/domain/schema";
import { diagramScope } from "@/modules/diagram/server/scope";

const library = [
  { name: "Beta", updatedAt: "2024-01-02T00:00:00.000Z" },
  { name: "alpha", updatedAt: "2024-01-03T00:00:00.000Z" },
  { name: "Alpine", updatedAt: "2024-01-01T00:00:00.000Z" },
];

test("search ignores case and surrounding spaces", () => {
  assert.deepEqual(filterDiagramsByName(library, "  ALP ").map(({ name }) => name), ["alpha", "Alpine"]);
  assert.equal(filterDiagramsByName(library, "   ").length, library.length);
  assert.equal(filterDiagramsByName(library, "z".repeat(120)).length, 0);
});

test("diagrams sort by last modification and then by name", () => {
  assert.deepEqual(sortDiagrams(library, "updated").map(({ name }) => name), ["alpha", "Beta", "Alpine"]);
  assert.deepEqual(sortDiagrams(library, "name").map(({ name }) => name), ["alpha", "Alpine", "Beta"]);
  assert.deepEqual(library.map(({ name }) => name), ["Beta", "alpha", "Alpine"]);
});

test("duplicating a diagram creates an independent document and keeps its contents", () => {
  const parent = createShape("container.vpc", "vpc", { x: 0, y: 0 });
  const child = { ...createRectangle("child", { x: 40, y: 90 }), parentId: "vpc", rotation: 15, style: { fill: "#112233" } };
  const left = { ...createRectangle("left", { x: 320, y: 20 }), groupId: "pair" };
  const right = { ...createRectangle("right", { x: 420, y: 20 }), groupId: "pair" };
  const source = diagramSchema.parse({
    ...createDiagram("source"),
    name: "Network",
    revision: 4,
    nodes: [parent, child, left, right],
    nodeOrder: ["vpc", "child", "left", "right"],
    edges: [{
      id: "link",
      source: { kind: "attached", nodeId: "left", portId: "right" },
      target: { kind: "attached", nodeId: "right", portId: "left" },
      route: { mode: "auto", kind: "straight" },
      style: { stroke: "#abcdef", arrowEnd: true },
    }],
    viewport: { x: 12, y: 8, zoom: 1.2 },
  });
  const copy = duplicateDiagram(source, "copy-1");
  assert.equal(copy.id, "copy-1");
  assert.equal(copy.revision, 0);
  assert.equal(copy.name, "Copy of Network");
  assert.notEqual(copy.nodes, source.nodes);
  assert.deepEqual(copy.nodes, source.nodes);
  assert.deepEqual(copy.edges, source.edges);
  assert.deepEqual(copy.nodeOrder, source.nodeOrder);
  assert.deepEqual(copy.viewport, source.viewport);
  copy.nodes[1].position.x = 999;
  assert.equal(source.nodes[1].position.x, 40);
  assert.equal(copyDiagramName("N".repeat(200)).length, 200);
});

test("an existing stored diagram keeps its id without a slot rewrite", () => {
  const card = createRectangle("card", { x: 10, y: 20 });
  const diagram = readStoredDiagram({
    _id: "legacy-diagram",
    schemaVersion: 1,
    revision: 4,
    name: "Legacy",
    nodes: [card],
    edges: [{
      id: "link",
      source: { nodeId: "card", portId: "right" },
      target: { kind: "free", point: { x: 180, y: 40 } },
      route: { mode: "auto", kind: "orthogonal" },
      style: {},
    }],
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  assert.equal(diagram.id, "legacy-diagram");
  assert.equal(diagram.schemaVersion, 2);
  assert.equal(diagram.revision, 4);
  assert.equal(diagram.nodes[0].id, "card");
  assert.equal(diagram.edges[0].source.kind, "attached");
  assert.equal("ownerId" in diagram, false);
});

test("diagram queries use only the owner resolved by the server", () => {
  assert.equal(resolveDevelopmentIdentity({ NODE_ENV: "production", AUTH_DISABLED: "true" }), null);
  assert.deepEqual(diagramScope("owner-a", "diagram-1"), { _id: "diagram-1", ownerId: "owner-a" });
  assert.deepEqual(diagramScope("owner-b"), { ownerId: "owner-b" });
  assert.notEqual(diagramScope("owner-a", "diagram-1").ownerId, "owner-b");
  assert.throws(() => diagramScope(""), /owner/);
});
