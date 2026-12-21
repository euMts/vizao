import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const clientInfo = { name: "vizao-test", version: "1" };
const invalid = () => randomBytes(32).toString("base64url");

async function bridge(url, token, valid) {
  const dir = await mkdtemp(join(tmpdir(), "vizao-test-"));
  const path = join(dir, "headers");
  const client = new Client(clientInfo);
  try {
    await writeFile(path, "Authorization: Bearer " + token + "\n", { mode: 0o600 });
    const transport = new StdioClientTransport({
      command: process.env.MCP_REMOTE_BIN ?? "mcp-remote",
      args: [url.href, "--header-file", path, "--no-oauth", "--transport", "http-only"],
      env: { MCP_REMOTE_CONFIG_DIR: dir, PATH: process.env.PATH },
      stderr: "pipe",
    });
    let negotiated;
    transport.setProtocolVersion = (version) => {
      negotiated = version;
    };
    let stderr = "";
    transport.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const connecting = client.connect(transport, { timeout: 15000 });
    if (valid) {
      await connecting;
      assert.equal(negotiated, "2025-11-25");
      console.log("STDIO negotiated", negotiated);
      assert.equal((await client.listTools()).tools.length, 6);
      assert.ok((await client.callTool({ name: "list_diagrams", arguments: {} })).structuredContent);
    } else {
      await assert.rejects(connecting);
      assert.match(stderr.replaceAll(token, "[redacted]"), /401|unauthorized/i);
    }
    assert.ok(!stderr.includes(token));
    console.log("STDIO http-only", valid ? "authenticated" : "401 without OAuth");
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function exercise(token, base, restart) {
  const url = new URL("/api/mcp", base);
  const headers = {
    authorization: "Bearer " + token,
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
  };
  const status = async (method = "GET", extra = {}, body) =>
    (await fetch(url, { method, headers: { ...headers, ...extra }, body, redirect: "manual" })).status;
  assert.equal(await status("GET", { authorization: "" }), 401);
  assert.equal(await status("GET", { authorization: "Bearer " + invalid() }), 401);
  assert.equal(await status("GET", { origin: "null" }), 403);
  assert.equal(await status(), 405);
  assert.equal(await status("DELETE"), 405);
  assert.equal(await status("POST", {}, " ".repeat(1048577)), 413);
  assert.equal(await status("POST", {}, '{"__proto__":{}}'), 400);
  assert.equal(await status("POST", { "content-type": "text/plain" }, "{}"), 415);
  assert.equal(await status("POST", { accept: "text/plain" }, "{}"), 406);
  const client = new Client(clientInfo);
  const versions = new Set();
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers },
    fetch: (uri, options) => {
      const version = new Headers(options.headers).get("mcp-protocol-version");
      if (version) versions.add(version);
      return fetch(uri, options);
    },
  });
  await client.connect(transport);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const ok = async (...args) => {
    const r = await call(...args);
    if (r.isError) throw new Error(args[0] + " " + JSON.parse(r.content[0].text).code);
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
    return r.structuredContent;
  };
  const error = async (code, ...args) => {
    const r = await call(...args);
    assert.equal(r.isError, true);
    assert.equal(JSON.parse(r.content[0].text).code, code);
  };
  try {
    assert.deepEqual(client.getServerCapabilities(), { tools: {} });
    assert.equal((await client.listTools()).tools.length, 6);
    console.log("SDK negotiation", [...versions]);
    const shapes = await ok("get_shape_library", { limit: 1 });
    assert.ok(shapes.nextCursor);
    await error("INVALID_CURSOR", "get_shape_library", { query: "redis", cursor: shapes.nextCursor });
    await error("INVALID_ARGUMENT", "list_diagrams", { ownerId: "someone" });
    const create = {
      requestId: randomUUID(),
      title: "Protocol",
      operations: [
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
      ],
    };
    const broken = { name: "delete_nodes", arguments: { ids: ["missing"] } };
    await error("VALIDATION_FAILED", "create_diagram", { ...create, operations: [...create.operations, broken] });
    assert.equal((await ok("list_diagrams")).items.length, 0);
    const [a, b] = await Promise.all([ok("create_diagram", create), ok("create_diagram", create)]);
    assert.deepEqual(a, b);
    assert.equal(a.revision, 1);
    await error("IDEMPOTENCY_CONFLICT", "create_diagram", { ...create, title: "different" });
    const target = { diagramId: a.diagramId };
    const graph = () => ok("get_diagram", target);
    const initial = await graph();
    assert.equal(initial.nodes.find((n) => n.id === a.refs.sub).parentId, a.refs.vpc);
    assert.equal(initial.edges.length, 1);
    assert.equal((await fetch(a.url)).status, 200);
    const api = await (await fetch(base + "/api/diagrams/" + target.diagramId)).json();
    assert.equal(api.revision, 1);
    assert.ok(!("receipts" in api));
    assert.deepEqual(api.nodes, initial.nodes);
    const change = (label) => ({ name: "update_nodes", arguments: { updates: [{ id: a.refs.api, label }] } });
    const edit = { ...target, expectedRevision: 1, operations: [change("Orders")] };
    assert.equal((await ok("validate_diagram", edit)).valid, true);
    await error("VALIDATION_FAILED", "update_diagram", {
      ...edit,
      requestId: randomUUID(),
      operations: [...edit.operations, broken],
    });
    assert.deepEqual(await graph(), initial);
    await error("VALIDATION_FAILED", "update_diagram", {
      ...edit,
      requestId: randomUUID(),
      operations: [change(initial.nodes.find((n) => n.id === a.refs.api).data.label)],
    });
    const update = { ...edit, requestId: randomUUID() };
    const [u, v] = await Promise.all([ok("update_diagram", update), ok("update_diagram", update)]);
    assert.deepEqual(u, v);
    assert.equal(u.revision, 2);
    const races = await Promise.all(
      ["A", "B"].map((label) =>
        call("update_diagram", {
          ...target,
          expectedRevision: 2,
          requestId: randomUUID(),
          operations: [change(label)],
        }),
      ),
    );
    assert.equal(races.filter((r) => !r.isError).length, 1);
    assert.equal(JSON.parse(races.find((r) => r.isError).content[0].text).code, "REVISION_CONFLICT");
    assert.equal((await graph()).revision, 3);
    assert.deepEqual((await graph()).edges, initial.edges);
    assert.equal((await ok("list_diagrams")).items.length, 1);
    const other = await ok("create_diagram", { ...create, requestId: randomUUID() });
    const page = await ok("list_diagrams", { limit: 1 });
    assert.ok(page.nextCursor);
    assert.notEqual(
      (await ok("list_diagrams", { cursor: page.nextCursor })).items[0].diagramId,
      page.items[0].diagramId,
    );
    await error("IDEMPOTENCY_CONFLICT", "update_diagram", { ...update, diagramId: other.diagramId });
    const otherUrl = base + "/api/diagrams/" + other.diagramId;
    const stored = await (await fetch(otherUrl)).json();
    const [autosave, mcp] = await Promise.all([
      fetch(otherUrl, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...stored, name: "Editor" }),
      }),
      call("update_diagram", {
        diagramId: other.diagramId,
        expectedRevision: 1,
        requestId: randomUUID(),
        operations: [
          { name: "update_nodes", arguments: { updates: [{ id: other.refs.api, label: "External" }] } },
        ],
      }),
    ]);
    if (autosave.ok) assert.equal(JSON.parse(mcp.content[0].text).code, "REVISION_CONFLICT");
    else {
      assert.equal(autosave.status, 409);
      assert.equal(mcp.structuredContent.revision, 2);
    }
    const saved = await (await fetch(otherUrl)).json();
    assert.equal(saved.revision, 2);
    assert.equal(saved.name === "Editor", autosave.ok);
    console.log("Six tools, validation, CAS, rollback and replay passed");
    await bridge(url, token, true);
    await bridge(url, invalid(), false);
    await restart({ VIZAO_MCP_ENABLED: "false" });
    assert.equal(await status(), 404);
    await restart({ VIZAO_BASE_URL: "http://invalid.example" });
    assert.equal(await status(), 503);
    await restart({ VIZAO_MCP_TOKEN_SHA256: "0".repeat(64) });
    assert.equal(await status("POST", {}, "{}"), 401);
    await restart({ VIZAO_MCP_SCOPES: "diagrams:read" });
    await assert.rejects(call("update_diagram", update), { code: 403 });
    assert.equal((await graph()).revision, 3);
    await restart();
    assert.deepEqual(await ok("update_diagram", update), u);
    assert.deepEqual(await ok("create_diagram", create), a);
    assert.equal((await graph()).revision, 3);
    await restart({ MONGODB_URI: "mongodb://127.0.0.1:1/vizao-validation", VIZAO_MCP_CALLS_PER_MINUTE: "1" });
    await error("SERVICE_UNAVAILABLE", "list_diagrams");
    assert.equal(await status("POST", {}, "{}"), 429);
    console.log("Restart, revocation, read scope, unavailable Mongo and throttling passed");
  } finally {
    await client.close();
  }
}
