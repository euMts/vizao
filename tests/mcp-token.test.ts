import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { parseEnv } from "node:util";
import { inputLimits } from "@/lib/input-limits";
import { authenticate, tokenExpiry } from "@/modules/mcp/auth";
import { main } from "../scripts/mcp-token.mjs";

const day = 86_400_000;
const base = "http://127.0.0.1:3000";
const posix = process.platform !== "win32";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const offline: typeof fetch = async () => {
  throw new TypeError("fetch failed");
};

/** Every path lives in a temporary directory. The real home and environment files are never used. */
function sandbox(t: TestContext, files: Record<string, string> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "vizao-mcp-token-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, "project");
  const home = join(directory, "home");
  mkdirSync(root);
  mkdirSync(home);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  const headerPath = join(home, ".config", "vizao", "claude.headers");
  const lines: string[] = [];
  const read = (name = ".env.local") => readFileSync(join(root, name), "utf8");
  return {
    root,
    headerPath,
    read,
    values: (name?: string) => parseEnv(read(name)) as Record<string, string | undefined>,
    header: () => readFileSync(headerPath, "utf8"),
    token: () => readFileSync(headerPath, "utf8").trim().replace("Authorization: Bearer ", ""),
    writeHeader(token: string) {
      mkdirSync(join(home, ".config", "vizao"), { recursive: true });
      writeFileSync(headerPath, `Authorization: Bearer ${token}\n`, { mode: 0o600 });
    },
    /** All output of the sandbox so far. */
    output: () => lines.join("\n"),
    async run(args: string[], options: { env?: Record<string, string>; fetcher?: typeof fetch } = {}) {
      const from = lines.length;
      const push = (line: string) => void lines.push(line);
      const code = await main(args, { root, home, env: {}, fetcher: offline, out: push, err: push, ...options });
      return { code, output: lines.slice(from).join("\n") };
    },
  };
}
const request = (token: string) =>
  new Request(`${base}/api/mcp`, { headers: { host: new URL(base).host, authorization: `Bearer ${token}` } });
const serverEnv = (values: Record<string, string | undefined>) => ({
  ...values,
  NODE_ENV: "development",
  AUTH_DISABLED: "true",
});

test("setup configures a new installation without printing the token", async (t) => {
  const box = sandbox(t, { ".env.local": "AUTH_DISABLED=true\n" });
  const { code, output } = await box.run(["setup"]);
  assert.equal(code, 0);
  assert.match(box.header(), /^Authorization: Bearer [\w-]{43}\n$/);
  const values = box.values();
  assert.equal(values.VIZAO_MCP_ENABLED, "true");
  assert.equal(values.VIZAO_BASE_URL, base);
  assert.equal(values.VIZAO_MCP_SCOPES, "diagrams:read,diagrams:write");
  assert.equal(values.VIZAO_MCP_TOKEN_SHA256, sha256(box.token()));
  const days = (Date.parse(values.VIZAO_MCP_EXPIRES_AT ?? "") - Date.now()) / day;
  assert.ok(days > 89.9 && days <= 90);
  assert.ok(typeof authenticate(request(box.token()), serverEnv(values)) !== "number");
  assert.ok(output.includes(JSON.stringify(box.headerPath)));
  assert.ok(!output.includes(box.token()) && !box.read().includes(box.token()));
  if (posix) {
    assert.equal(statSync(box.headerPath).mode & 0o777, 0o600);
    assert.equal(statSync(join(box.headerPath, "..")).mode & 0o777, 0o700);
  }
});

test("setup preserves the rest of the environment file", async (t) => {
  const before = [
    "# Database",
    "MONGODB_URI='mongodb://127.0.0.1/x?a=1#b'",
    "",
    "VIZAO_MCP_SCOPES=diagrams:read # keep this comment",
    "VIZAO_BASE_URL=http://127.0.0.1:3005",
    "export VIZAO_MCP_ENABLED=false",
    "# VIZAO_MCP_CALLS_PER_MINUTE=60",
    "VIZAO_MCP_TOKEN_SHA256=",
    "VIZAO_MCP_EXPIRES_AT=",
    'LAST="value"',
  ].join("\r\n");
  const box = sandbox(t, { ".env.local": before });
  if (posix) chmodSync(join(box.root, ".env.local"), 0o640);
  assert.equal((await box.run(["setup", "--read-only", "--days", "1"])).code, 0);
  const values = box.values();
  assert.equal(
    box.read(),
    before
      .replace("ENABLED=false", "ENABLED=true")
      .replace("SHA256=", `SHA256=${values.VIZAO_MCP_TOKEN_SHA256}`)
      .replace("EXPIRES_AT=", `EXPIRES_AT=${values.VIZAO_MCP_EXPIRES_AT}`),
  );
  if (posix) assert.equal(statSync(join(box.root, ".env.local")).mode & 0o777, 0o640);
  assert.deepEqual(readdirSync(box.root), [".env.local"]);
});

test("a multiline value that contains a setting is never edited", async (t) => {
  const before = 'NOTE="first\nVIZAO_MCP_ENABLED=false\n"\n';
  const box = sandbox(t, { ".env.local": before });
  assert.equal((await box.run(["setup"])).code, 1);
  assert.equal(box.read(), before);
  assert.ok(!existsSync(box.headerPath));
});

test("the edited file follows the Next development precedence", async (t) => {
  const mcp = "VIZAO_MCP_ENABLED=false\n";
  const cases: [Record<string, string>, string][] = [
    [{}, ".env.local"],
    [{ ".env": "OTHER=1\n" }, ".env.local"],
    [{ ".env": mcp }, ".env"],
    [{ ".env": mcp, ".env.local": "OTHER=1\n" }, ".env"],
    [{ ".env": mcp, ".env.local": mcp }, ".env.local"],
  ];
  for (const [files, target] of cases) {
    const box = sandbox(t, files);
    assert.equal((await box.run(["setup"])).code, 0);
    assert.equal(box.values(target).VIZAO_MCP_ENABLED, "true");
    for (const [name, text] of Object.entries(files)) if (name !== target) assert.equal(box.read(name), text);
  }
});

test("--env-file selects the file and refuses one that is overridden", async (t) => {
  const box = sandbox(t, { ".env.local": "VIZAO_MCP_ENABLED=false\n" });
  assert.equal((await box.run(["setup", "--env-file", ".env"])).code, 1);
  assert.ok(!existsSync(join(box.root, ".env")) && !existsSync(box.headerPath));
  assert.equal((await box.run(["setup", "--env-file", "custom.env"])).code, 0);
  assert.equal(box.values("custom.env").VIZAO_MCP_ENABLED, "true");
  assert.equal(box.read(), "VIZAO_MCP_ENABLED=false\n");
});

test("invalid arguments and production change nothing", async (t) => {
  const box = sandbox(t);
  const { minDays, maxDays } = inputLimits.mcpToken;
  const invalid = [
    [],
    ["unknown"],
    ["toString"],
    ["setup", "extra"],
    ["setup", "--unknown"],
    ["setup", "--days"],
    ["setup", "--env-file", ""],
    ["renew", "--read-only"],
    ["doctor", "--days", "5"],
    ...[String(minDays - 1), String(maxDays + 1), "1.5", "abc", "", "1e2"].map((days) => ["setup", `--days=${days}`]),
  ];
  for (const args of invalid) assert.equal((await box.run(args)).code, 1, args.join(" "));
  assert.equal((await box.run(["setup"], { env: { NODE_ENV: "production" } })).code, 1);
  assert.equal((await box.run(["setup"], { env: { npm_config_read_only: "true" } })).code, 1);
  assert.deepEqual(readdirSync(box.root), []);
  assert.ok(!existsSync(box.headerPath));
  for (const days of [minDays, maxDays]) assert.equal((await sandbox(t).run(["setup", "--days", String(days)])).code, 0);
});

test("setup refuses to overwrite a token or a header file", async (t) => {
  const box = sandbox(t);
  await box.run(["setup"]);
  const [env, header] = [box.read(), box.header()];
  const { code, output } = await box.run(["setup"]);
  assert.equal(code, 1);
  assert.match(output, /mcp:renew.*mcp:rotate/);
  assert.deepEqual([box.read(), box.header()], [env, header]);

  const leftover = sandbox(t);
  leftover.writeHeader(randomBytes(32).toString("base64url"));
  const old = leftover.header();
  assert.match((await leftover.run(["setup"])).output, /mcp:rotate/);
  assert.equal(leftover.header(), old);
  assert.ok(!existsSync(join(leftover.root, ".env.local")));
  assert.equal((await leftover.run(["rotate"])).code, 0);
  assert.equal(leftover.values().VIZAO_MCP_TOKEN_SHA256, sha256(leftover.token()));
  assert.equal(leftover.values().VIZAO_MCP_ENABLED, "true");
});

test("renew restores an expired token and changes only the expiry", async (t) => {
  const box = sandbox(t);
  await box.run(["setup"]);
  const expiry = box.values().VIZAO_MCP_EXPIRES_AT ?? "";
  const expired = box.read().replace(expiry, "2020-01-01T00:00:00.000Z");
  writeFileSync(join(box.root, ".env.local"), expired);
  const header = box.header();
  assert.equal(authenticate(request(box.token()), serverEnv(box.values())), 401);
  assert.equal((await box.run(["renew", "--days", "30"])).code, 0);
  assert.equal(box.header(), header);
  const renewed = box.values().VIZAO_MCP_EXPIRES_AT ?? "";
  assert.equal(box.read(), expired.replace("2020-01-01T00:00:00.000Z", renewed));
  assert.ok(typeof authenticate(request(box.token()), serverEnv(box.values())) !== "number");
  assert.equal((await box.run(["renew", "--days", "1"])).code, 1);
  assert.equal(box.values().VIZAO_MCP_EXPIRES_AT, renewed);
});

test("renew refuses a token that does not match the digest", async (t) => {
  const box = sandbox(t);
  await box.run(["setup"]);
  const env = box.read();
  const other = randomBytes(32).toString("base64url");
  box.writeHeader(other);
  const { code, output } = await box.run(["renew"]);
  assert.equal(code, 1);
  assert.match(output, /mcp:rotate/);
  assert.ok(!output.includes(other));
  assert.equal(box.read(), env);
});

test("rotate replaces the token and invalidates the previous one", async (t) => {
  const box = sandbox(t);
  assert.match((await box.run(["rotate"])).output, /mcp:setup/);
  await box.run(["setup", "--read-only"]);
  const old = box.token();
  const { code, output } = await box.run(["rotate"]);
  assert.equal(code, 0);
  assert.match(output, /reopen Claude/);
  assert.notEqual(box.token(), old);
  assert.equal(box.values().VIZAO_MCP_SCOPES, "diagrams:read");
  assert.equal(authenticate(request(old), serverEnv(box.values())), 401);
  assert.ok(typeof authenticate(request(box.token()), serverEnv(box.values())) !== "number");
  assert.ok(!box.output().includes(old) && !box.output().includes(box.token()));
});

test("a failed environment write restores the header file", async (t) => {
  const box = sandbox(t);
  const target = ["--env-file", join("missing", ".env.local")];
  assert.equal((await box.run(["setup", ...target])).code, 1);
  assert.ok(!existsSync(box.headerPath));
  box.writeHeader(randomBytes(32).toString("base64url"));
  const header = box.header();
  assert.equal((await box.run(["rotate", ...target])).code, 1);
  assert.equal(box.header(), header);
  assert.deepEqual(readdirSync(join(box.headerPath, "..")), ["claude.headers"]);
});

test("doctor tells failures apart, changes nothing and never prints the token", async (t) => {
  const box = sandbox(t, { ".env.local": "AUTH_DISABLED=true\n" });
  const path = join(box.root, ".env.local");
  assert.match((await box.run(["doctor"])).output, /no token[\s\S]*mcp:setup/);
  await box.run(["setup"]);
  const token = box.token();
  const env = box.read();
  const header = box.header();
  const calls: { url: string; init?: RequestInit }[] = [];
  const answer =
    (status: number, body?: unknown): typeof fetch =>
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    };
  const connected = answer(200, { result: { serverInfo: { name: "vizao" } } });

  const healthy = await box.run(["doctor"], { fetcher: connected });
  assert.equal(healthy.code, 0, healthy.output);
  assert.equal(calls[0].url, `${base}/api/mcp`);
  assert.equal(calls[0].init?.redirect, "manual");
  assert.equal(new Headers(calls[0].init?.headers).get("authorization"), `Bearer ${token}`);
  assert.equal(JSON.parse(String(calls[0].init?.body)).method, "initialize");
  assert.deepEqual([box.read(), box.header()], [env, header]);

  async function expectFailure(pattern: RegExp, fetcher: typeof fetch) {
    const { code, output } = await box.run(["doctor"], { fetcher });
    assert.equal(code, 1);
    assert.match(output, pattern);
  }
  await expectFailure(/not running[\s\S]*npm run dev/, offline);
  await expectFailure(/rejected the token/, answer(401));
  await expectFailure(/Another app/, answer(200, {}));
  writeFileSync(path, env.replace("ENABLED=true", "ENABLED=false"));
  await expectFailure(/MCP is disabled/, answer(404));
  writeFileSync(path, env.replace(/EXPIRES_AT=.*/, "EXPIRES_AT=2020-01-01"));
  await expectFailure(/expired at 2020-01-01[\s\S]*mcp:renew/, answer(401));
  writeFileSync(path, env.replace(/SHA256=.*/, `SHA256=${"0".repeat(64)}`));
  await expectFailure(/does not match[\s\S]*mcp:rotate/, answer(401));
  // A token pasted in the wrong place must not be echoed either.
  writeFileSync(path, env.replace(/SHA256=.*/, `SHA256=${token}`));
  await expectFailure(/digest is malformed/, answer(503));
  calls.length = 0;
  writeFileSync(path, env.replace(base, "http://example.org"));
  await expectFailure(/VIZAO_BASE_URL/, connected);
  assert.equal(calls.length, 0);
  writeFileSync(path, env);
  if (posix) {
    chmodSync(box.headerPath, 0o644);
    await expectFailure(/chmod 600/, connected);
  }
  assert.ok(!box.output().includes(token));
});

test("the expiry state is reported only for the correct token", () => {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const state = (remaining: number, sent = token) =>
    tokenExpiry(
      request(sent),
      { VIZAO_MCP_TOKEN_SHA256: sha256(token), VIZAO_MCP_EXPIRES_AT: new Date(now + remaining).toISOString() },
      now,
    )?.state;
  assert.equal(state(-1), "expired");
  assert.equal(state(0), "expired");
  assert.equal(state(7 * day - 1), "expiring");
  assert.equal(state(7 * day), undefined);
  assert.equal(state(-1, randomBytes(32).toString("base64url")), undefined);
});

test("the server logs expiry once per hour and keeps every 401 identical", async (t) => {
  // "server-only" throws outside a React Server environment, so replace it before loading the server.
  const load = createRequire(join(process.cwd(), "tests", "mcp-token.test.ts"));
  const id = load.resolve("server-only");
  load.cache[id] = { id, filename: id, loaded: true, exports: {} } as unknown as NodeJS.Module;
  const { handle } = await import("@/modules/mcp/server");

  const token = randomBytes(32).toString("base64url");
  const digest = sha256(token);
  const previous = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  });
  const configure = (remaining: number) =>
    Object.assign(process.env, {
      NODE_ENV: "development",
      AUTH_DISABLED: "true",
      VIZAO_BASE_URL: base,
      VIZAO_MCP_ENABLED: "true",
      VIZAO_MCP_SCOPES: "diagrams:read",
      VIZAO_MCP_TOKEN_SHA256: digest,
      VIZAO_MCP_EXPIRES_AT: new Date(Date.now() + remaining).toISOString(),
    });
  delete process.env.VIZAO_MCP_ALLOWED_ORIGINS;
  delete process.env.VIZAO_MCP_CALLS_PER_MINUTE;
  const logged: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => void logged.push(args.join(" ")));
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  const snapshot = async (sent: string) => {
    const response = await handle(request(sent));
    return { status: response.status, body: await response.text(), headers: [...response.headers] };
  };

  configure(day);
  const incorrect = await snapshot(randomBytes(32).toString("base64url"));
  assert.equal(incorrect.status, 401);
  assert.equal(incorrect.body, "");
  assert.equal(logged.length, 0);

  configure(-day);
  assert.deepEqual(await snapshot(token), incorrect);
  assert.deepEqual(await snapshot(token), incorrect);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /expired at \d{4}-.*npm run mcp:renew/);
  clock += inputLimits.mcpToken.warnIntervalMs;
  assert.deepEqual(await snapshot(token), incorrect);
  assert.equal(logged.length, 2);

  configure(6 * day);
  // An authenticated GET stops at 405, before any database access.
  assert.equal((await snapshot(token)).status, 405);
  assert.equal(logged.length, 3);
  assert.match(logged[2], /expires at/);
  configure(8 * day);
  clock += inputLimits.mcpToken.warnIntervalMs;
  assert.equal((await snapshot(token)).status, 405);
  assert.equal(logged.length, 3);
  assert.ok(logged.every((line) => !line.includes(token) && !line.includes(digest)));
});
