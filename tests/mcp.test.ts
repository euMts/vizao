import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { authenticate } from "@/modules/mcp/auth";
import { catalog } from "@/modules/mcp/contracts";
import { batch } from "@/modules/mcp/batch";
import { createDiagram } from "@/modules/diagram/domain/schema";
import { inputLimits } from "@/lib/input-limits";

const base = "http://127.0.0.1:3101";
const token = randomBytes(32).toString("base64url");
const settings = {
  NODE_ENV: "development",
  AUTH_DISABLED: "true",
  VIZAO_BASE_URL: base,
  VIZAO_MCP_ENABLED: "true",
  VIZAO_MCP_TOKEN_SHA256: createHash("sha256").update(token).digest("hex"),
  VIZAO_MCP_SCOPES: "diagrams:read",
  VIZAO_MCP_EXPIRES_AT: new Date(Date.now() + 60000).toISOString(),
};
function auth(env = {}, headers = {}, query = "") {
  return authenticate(
    new Request(base + "/api/mcp" + query, {
      headers: { host: new URL(base).host, authorization: "Bearer " + token, ...headers },
    }),
    { ...settings, ...env },
  );
}
test("MCP requires local development identity and explicit opt-in", () => {
  for (const env of [{ NODE_ENV: "production" }, { AUTH_DISABLED: "false" }, { VIZAO_MCP_ENABLED: "false" }])
    assert.equal(auth(env), 404);
  for (const env of [
    { VIZAO_BASE_URL: "http://example.org" },
    { VIZAO_MCP_TOKEN_SHA256: "" },
    { VIZAO_MCP_SCOPES: "admin" },
    { VIZAO_MCP_ALLOWED_ORIGINS: "*" },
  ])
    assert.equal(auth(env), 503);
  assert.equal(auth({}, {}, "?token=x"), 400);
});
test("MCP validates transport, revocation and scope independently", () => {
  assert.equal(auth({}, { host: "other", "x-forwarded-host": new URL(base).host }), 403);
  assert.equal(auth({}, { origin: "null" }), 403);
  assert.equal(auth({}, { origin: "https://other.invalid" }), 403);
  assert.equal(auth({}, { authorization: "", cookie: "authenticated=true" }), 401);
  assert.equal(auth({ VIZAO_MCP_TOKEN_SHA256: "0".repeat(64) }), 401);
  assert.equal(auth({ VIZAO_MCP_EXPIRES_AT: "2000-01-01" }), 401);
  const actor = auth({}, { origin: base, "x-forwarded-host": "other" });
  assert.ok(typeof actor !== "number" && !actor.write && actor.base === base);
});
const operations = [
  {
    name: "create_nodes",
    arguments: {
      nodes: [
        { type: "architecture.api", ref: "api" },
        { type: "technology.postgresql", ref: "db" },
      ],
    },
  },
  { name: "create_edges", arguments: { edges: [{ source: "api", target: "db" }] } },
  { name: "create_container", arguments: { type: "container.subnet", ref: "sub", children: ["api", "db"] } },
  { name: "create_container", arguments: { type: "container.vpc", ref: "vpc", children: ["sub"] } },
];
const input = { title: "Orders", requestId: randomUUID(), operations };
test("all tool input contracts reject unknown fields and enforce bounds", () => {
  for (const tool of Object.values(catalog)) assert.equal(tool.input.safeParse({ ownerId: "x" }).success, false);
  for (const limit of [0, 101, NaN, Infinity, "10"])
    assert.equal(catalog.list_diagrams.input.safeParse({ limit }).success, false);
  assert.throws(() =>
    catalog.get_shape_library.input.parse({ query: "x".repeat(inputLimits.shapeSearch.maxLength + 1) }),
  );
  assert.throws(() => catalog.get_diagram.input.parse({ diagramId: "" }));
  assert.throws(() => catalog.update_diagram.input.parse({ diagramId: "d", requestId: randomUUID(), operations }));
  assert.throws(() => catalog.validate_diagram.input.parse({ diagramId: "d", operations }));
  for (const invalid of [
    { title: " " },
    { operations: [] },
    { operations: Array(101).fill(operations[0]) },
    { requestId: "x" },
    { operations: [{ name: "create_nodes", arguments: { nodes: [{ type: "rectangle", owner: "other" }] } }] },
    {
      operations: [{ name: "move_nodes", arguments: { moves: [{ id: "api", position: { x: Infinity, y: 0 } }] } }],
    },
  ])
    assert.throws(() => catalog.create_diagram.input.parse({ ...input, ...invalid }));
});
const run = (ops: unknown = operations) =>
  batch(
    createDiagram("d"),
    catalog.create_diagram.input.parse({ ...input, operations: ops }).operations,
    new AbortController().signal,
  );
test("MCP uses deterministic domain placement and preserves nested graph on incremental edit", () => {
  const { diagram, refs, report, blocked } = run();
  assert.ok(report.valid && !blocked);
  assert.deepEqual(
    diagram.nodes.map((n) => n.position),
    run().diagram.nodes.map((n) => n.position),
  );
  assert.equal(diagram.nodes.find((n) => n.id === refs.api)?.parentId, refs.sub);
  const signal = new AbortController().signal;
  const changed = batch(
    diagram,
    [{ name: "update_nodes", arguments: { updates: [{ id: refs.api, label: "New" }] } }],
    signal,
  );
  assert.deepEqual(changed.diagram.edges, diagram.edges);
  assert.deepEqual(changed.affectedIds, [refs.api]);
  assert.deepEqual(batch(diagram, undefined, signal).affectedIds, []);
  const removed = batch(diagram, [{ name: "delete_nodes", arguments: { ids: [refs.api] } }], signal);
  assert.equal(removed.diagram.edges.length, 0);
  assert.equal(diagram.edges.length, 1);
});
test("bad references, cycles, collisions, locks, unknown shapes and cancellation fail closed", () => {
  assert.throws(() =>
    run([...operations, { name: "reparent_nodes", arguments: { ids: ["vpc"], parentId: "sub" } }]),
  );
  assert.throws(() => run([operations[1]]));
  assert.throws(() => run([operations[0], operations[0]]), /INVALID_ARGUMENT/);
  assert.throws(() => run([{ name: "create_nodes", arguments: { nodes: [{ type: "fake" }] } }]), /UNKNOWN_SHAPE/);
  const { diagram, refs } = run();
  for (const flag of ["locked", "hidden"]) {
    const protectedGraph = { ...diagram, nodes: diagram.nodes.map((node) => ({ ...node, [flag]: true })) };
    assert.throws(() =>
      batch(
        protectedGraph,
        [{ name: "delete_nodes", arguments: { ids: [refs.api] } }],
        new AbortController().signal,
      ),
    );
  }
  assert.throws(() => batch(diagram, undefined, AbortSignal.abort()), /LIMIT_EXCEEDED/);
});

test("MCP body limits apply to streams and cancel stalled reads", async () => {
  const { readBoundedJson } = await import("@/modules/ai/body");
  const headers = { "content-type": "application/json" };
  const controller = new AbortController();
  const stalled = new Request(base, {
    method: "POST",
    headers,
    body: new ReadableStream(),
    duplex: "half",
  } as RequestInit);
  const result = readBoundedJson(stalled, 1024, controller.signal);
  controller.abort();
  assert.deepEqual(await result, { status: 408, error: "Request timed out." });
  const oversized = new Request(base, { method: "POST", headers, body: "[]" });
  assert.equal(oversized.headers.get("content-length"), null);
  assert.deepEqual(await readBoundedJson(oversized, 1), { status: 413, error: "The request is too large." });
});

test("MCP distinguishes preexisting overlap from new fixed collisions and enforces element budget", () => {
  const op = {
    name: "create_nodes",
    arguments: { nodes: ["a", "b"].map((ref) => ({ type: "rectangle", ref, position: { x: 80, y: 80 } })) },
  };
  const rejected = run([op]);
  assert.equal(rejected.blocked, true);
  assert.ok(!rejected.report.valid && rejected.report.counts.errors > 0);
  const unchanged = batch(rejected.diagram, undefined, new AbortController().signal);
  assert.equal(unchanged.blocked, false);
  assert.equal(unchanged.report.valid, false);
  const tooMany = Array.from({ length: inputLimits.mcp.elements + 1 }, (_, index) => ({
    ...rejected.diagram.nodes[0],
    id: "n" + index,
  }));
  assert.throws(
    () => batch({ ...createDiagram("d"), nodes: tooMany }, undefined, new AbortController().signal),
    /LIMIT_EXCEEDED/,
  );
});
