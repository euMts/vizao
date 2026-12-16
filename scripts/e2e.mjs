import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { MongoClient } = require("mongodb");
const root = process.cwd();
const copy = `${root}/.local/e2e-app`;
const port = 3100;
const validationUri = "mongodb://127.0.0.1:27017/vizao-validation";
const primaryUri = "mongodb://127.0.0.1:27017/vizao";
const ownerId = "local-development";

function databaseName(uri) {
  return new URL(uri).pathname.replace(/^\//, "");
}

function assertName(actual, expected) {
  if (actual !== expected) throw new Error(`Refusing database "${actual}"; expected "${expected}".`);
}

function listening(host, targetPort) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: targetPort }, () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", ...options });
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited ${code}`)));
  });
}

async function fingerprint(uri, expected) {
  assertName(databaseName(uri), expected);
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
  await client.connect();
  try {
    const db = client.db();
    assertName(db.databaseName, expected);
    const docs = await db.collection("diagrams").find({}, { projection: { revision: 1, updatedAt: 1 } }).sort({ _id: 1 }).toArray();
    return { database: db.databaseName, documents: docs.length, hash: createHash("sha256").update(JSON.stringify(docs)).digest("hex") };
  } finally {
    await client.close();
  }
}

async function cleanupValidation() {
  assertName(databaseName(validationUri), "vizao-validation");
  const client = new MongoClient(validationUri, { serverSelectionTimeoutMS: 3000 });
  await client.connect();
  try {
    const db = client.db();
    assertName(db.databaseName, "vizao-validation");
    const result = await db.collection("diagrams").deleteMany({ ownerId, slot: "initial" });
    return result.deletedCount;
  } finally {
    await client.close();
  }
}

async function prepareCopy() {
  await run("rsync", ["-a", "--delete", "--exclude", "node_modules", "--exclude", ".next", "--exclude", ".git", "--exclude", ".local", "--exclude", ".cursor", `${root}/`, `${copy}/`]);
  if (!existsSync(`${copy}/node_modules/next/package.json`)) {
    await run("cp", ["-al", `${root}/node_modules`, `${copy}/node_modules`]);
  }
  const configPath = `${copy}/next.config.ts`;
  const config = readFileSync(configPath, "utf8");
  if (!config.includes("root:")) {
    const next = config.replace("  turbopack: {\n    rules:", `  turbopack: {\n    root: ${JSON.stringify(copy)},\n    rules:`);
    if (next === config) throw new Error("Could not set the isolated Turbopack root.");
    writeFileSync(configPath, next);
  }
  writeFileSync(`${copy}/.env`, "MONGODB_URI=mongodb://127.0.0.1:27017/vizao-validation\nAUTH_DISABLED=true\n");
}

async function waitReady(child) {
  const started = Date.now();
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  while (Date.now() - started < 60_000) {
    if (child.exitCode != null) throw new Error(output || "Isolated server exited.");
    if (await listening("127.0.0.1", port)) {
      const response = await fetch(`http://127.0.0.1:${port}/app/shape-credits`).catch(() => null);
      if (response?.ok) return;
    }
    await delay(250);
  }
  throw new Error(output || "Isolated server did not become ready.");
}

const devServerUp = await listening("127.0.0.1", 3000);
if (await listening("127.0.0.1", port)) {
  throw new Error("Port 3100 is already in use. Stop the isolated validation server and run npm run test:e2e again. The development server on port 3000 was left running.");
}

const before = await fingerprint(primaryUri, "vizao");
let server;
let exitCode = 1;
try {
  await prepareCopy();
  server = spawn("npx", ["next", "dev", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: copy,
    env: { ...process.env, MONGODB_URI: validationUri, AUTH_DISABLED: "true" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  await waitReady(server);
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
  await run("npx", ["playwright", "test"], {
    env: {
      ...process.env,
      E2E_BASE_URL: `http://127.0.0.1:${port}`,
      ...(browsers ? { PLAYWRIGHT_BROWSERS_PATH: browsers } : {}),
    },
  });
  exitCode = 0;
} finally {
  if (server?.pid) {
    try { process.kill(-server.pid, "SIGTERM"); } catch { /* already stopped */ }
  }
  const deleted = await cleanupValidation().catch((error) => error.message);
  const after = await fingerprint(primaryUri, "vizao").catch((error) => ({ error: error.message }));
  const devServerStillUp = await listening("127.0.0.1", 3000);
  console.log(JSON.stringify({
    deletedValidationDocuments: deleted,
    primaryDatabaseUntouched: after.hash === before.hash,
    developmentServerPort3000: { before: devServerUp, after: devServerStillUp },
  }));
  if (after.hash !== before.hash) exitCode = 1;
  if (devServerUp && !devServerStillUp) exitCode = 1;
}
process.exit(exitCode);
