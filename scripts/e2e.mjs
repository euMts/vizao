import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import {
  assertValidationUri as validate, isolatedMongoPort as browserPort, primaryDatabase, testDatabaseUser, validationDatabase,
} from "./e2e-database.mjs";

const require = createRequire(import.meta.url);
const { MongoClient } = require("mongodb");
const root = process.cwd();
const protocol = process.argv[2] === "--mcp-protocol";
const copy = protocol ? `${root}/.local/mcp-app` : `${root}/.local/e2e-app`;
const port = protocol ? 3101 : 3100;
const isolatedMongoPort = protocol ? "27019" : browserPort;
const assertValidationUri = uri => validate(uri, isolatedMongoPort);
const mcpToken = randomBytes(32).toString("base64url");
const mcpBase = `http://127.0.0.1:${port}`;
const containerName = `vizao-e2e-mongo-${process.pid}`;
const rootUser = "vizao_e2e_root";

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

function runQuiet(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], ...options });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("close", (code) => code === 0 ? resolve(output.trim()) : reject(new Error(`${command} failed (${code}).`)));
  });
}

function validationUri(password) {
  const user = encodeURIComponent(testDatabaseUser);
  const secret = encodeURIComponent(password);
  return `mongodb://${user}:${secret}@127.0.0.1:${isolatedMongoPort}/${validationDatabase}?authSource=${validationDatabase}`;
}

function rootUri(password) {
  const user = encodeURIComponent(rootUser);
  const secret = encodeURIComponent(password);
  return `mongodb://${user}:${secret}@127.0.0.1:${isolatedMongoPort}/admin?authSource=admin`;
}

async function connectQuiet(uri) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 1000 });
  try {
    await client.connect();
    return client;
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
}

async function waitForAdmin(uri) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < 30_000) {
    try {
      const client = await connectQuiet(uri);
      try {
        await client.db("admin").command({ ping: 1 });
        return;
      } finally {
        await client.close();
      }
    } catch (error) {
      lastError = error;
      await delay(250);
    }
  }
  throw new Error(`Isolated database did not become ready. ${lastError instanceof Error ? lastError.name : ""}`.trim());
}

async function startDatabase() {
  if (await listening("127.0.0.1", Number(isolatedMongoPort))) {
    throw new Error(`Port ${isolatedMongoPort} is already in use. Stop that database and run npm run test:e2e again.`);
  }
  const rootPassword = randomBytes(24).toString("base64url");
  const password = randomBytes(24).toString("base64url");
  await runQuiet("docker", [
    "run", "-d", "--name", containerName, "--rm",
    "-p", `127.0.0.1:${isolatedMongoPort}:27017`,
    "-e", "MONGO_INITDB_ROOT_USERNAME",
    "-e", "MONGO_INITDB_ROOT_PASSWORD",
    "-e", "MONGO_INITDB_DATABASE",
    "mongo:8.0.13",
  ], {
    env: {
      ...process.env,
      MONGO_INITDB_ROOT_USERNAME: rootUser,
      MONGO_INITDB_ROOT_PASSWORD: rootPassword,
      MONGO_INITDB_DATABASE: validationDatabase,
    },
  });
  const admin = rootUri(rootPassword);
  try {
    await waitForAdmin(admin);
    const client = await connectQuiet(admin);
    try {
      await client.db(validationDatabase).command({
        createUser: testDatabaseUser,
        pwd: password,
        roles: [{ role: "readWrite", db: validationDatabase }],
      });
    } finally {
      await client.close();
    }
  } catch (error) {
    await runQuiet("docker", ["stop", containerName]).catch(() => undefined);
    const name = error instanceof Error ? error.name : "Error";
    const code = error && typeof error === "object" && "code" in error ? ` code ${error.code}` : "";
    throw new Error(`Could not prepare the isolated database (${name}${code}).`);
  }
  return validationUri(password);
}

async function assertCredentialsCannotUsePrimary(uri) {
  assertValidationUri(uri);
  const client = await connectQuiet(uri);
  try {
    if (client.db().databaseName !== validationDatabase) {
      throw new Error(`Refusing database "${client.db().databaseName}".`);
    }
    const status = await client.db(validationDatabase).command({ connectionStatus: 1 });
    const users = status.authInfo?.authenticatedUsers ?? [];
    const authenticated = users.some((user) => user.user === testDatabaseUser && user.db === validationDatabase);
    if (!authenticated) throw new Error("The test connection is not authenticated as the restricted user.");
    await expectDenied(() => client.db(primaryDatabase).collection("diagrams").findOne({}));
    await expectDenied(async () => {
      const inserted = await client.db(primaryDatabase).collection("diagrams").insertOne({ probe: true });
      await client.db(primaryDatabase).collection("diagrams").deleteOne({ _id: inserted.insertedId });
    });
  } finally {
    await client.close();
  }
}

async function expectDenied(operation) {
  try {
    await operation();
  } catch (error) {
    if (error?.code === 13) return;
    throw error;
  }
  throw new Error("The test user can access the primary database.");
}

async function cleanupValidation(uri) {
  assertValidationUri(uri);
  const client = await connectQuiet(uri);
  try {
    const db = client.db();
    if (db.databaseName !== validationDatabase) throw new Error(`Refusing database "${db.databaseName}".`);
    let deleted = 0;
    for (const name of ["diagrams", "ai_conversations", "ai_messages", "ai_runs", "ai_locks"]) {
      deleted += (await db.collection(name).deleteMany({})).deletedCount;
    }
    return deleted;
  } finally {
    await client.close();
  }
}

async function prepareCopy(uri) {
  assertValidationUri(uri);
  // rsync does not create missing parents, and a fresh clone has no .local folder.
  mkdirSync(copy, { recursive: true });
  await run("rsync", ["-a", "--delete", "--exclude", "node_modules", "--exclude", ".next", "--exclude", ".git", "--exclude", ".local", "--exclude", ".cursor", "--exclude", ".env", "--exclude", ".env.*", `${root}/`, `${copy}/`]);
  const lockStamp = String(statSync(`${root}/package-lock.json`).mtimeMs);
  const stampPath = `${copy}/node_modules/.vizao-lock-stamp`;
  const copiedStamp = existsSync(stampPath) ? readFileSync(stampPath, "utf8") : "";
  if (!existsSync(`${copy}/node_modules/next/package.json`) || copiedStamp !== lockStamp) {
    rmSync(`${copy}/node_modules`, { recursive: true, force: true });
    await run("cp", ["-al", `${root}/node_modules`, `${copy}/node_modules`]);
    writeFileSync(stampPath, lockStamp);
  }
  const configPath = `${copy}/next.config.ts`;
  const config = readFileSync(configPath, "utf8");
  if (!config.includes("root:")) {
    const next = config.replace("  turbopack: {\n    rules:", `  turbopack: {\n    root: ${JSON.stringify(copy)},\n    rules:`);
    if (next === config) throw new Error("Could not set the isolated Turbopack root.");
    writeFileSync(configPath, next);
  }
  for (const name of [".env.local", ".env.development", ".env.development.local"]) rmSync(`${copy}/${name}`, { force: true });
  const envPath = `${copy}/.env`;
  writeFileSync(envPath, `MONGODB_URI=${uri}\nAUTH_DISABLED=true\nAI_ENABLED=true\nAI_PROVIDER=simulated\n`);
  const written = readFileSync(envPath, "utf8").match(/^MONGODB_URI=(.*)\nAUTH_DISABLED=true\nAI_ENABLED=true\nAI_PROVIDER=simulated\n$/);
  if (!written) throw new Error("The isolated server environment is incomplete.");
  assertValidationUri(written[1]);
}

async function waitReady(child) {
  const started = Date.now();
  child.stdout.resume();
  child.stderr.resume();
  while (Date.now() - started < 60_000) {
    if (child.exitCode != null) throw new Error("Isolated server exited.");
    if (await listening("127.0.0.1", port)) {
      const response = await fetch(`http://127.0.0.1:${port}/app/shape-credits`).catch(() => null);
      if (response?.ok) return;
    }
    await delay(250);
  }
  throw new Error("Isolated server did not become ready.");
}

const devServerUp = await listening("127.0.0.1", 3000);
if (await listening("127.0.0.1", port)) {
  throw new Error(`Port ${port} is already in use.`);
}

let uri;
let server;
let exitCode = 1;
let deleted = 0;
let restrictedUserVerified = false;
try {
  uri = await startDatabase();
  await assertCredentialsCannotUsePrimary(uri);
  restrictedUserVerified = true;
  await prepareCopy(uri);
  const marker = copy + "/.local-egress";
  writeFileSync(marker, "");
  async function start(overrides = {}) {
    if (server?.pid) {
      process.kill(-server.pid, "SIGTERM");
      for (let i = 0; i < 100 && await listening("127.0.0.1", port); i++) await delay(100);
      if (await listening("127.0.0.1", port)) throw new Error("Previous server still running");
    }
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: copy,
      env: { ...process.env, MONGODB_URI: uri, AUTH_DISABLED: "true", AI_ENABLED: protocol ? "false" : "true",
        AI_PROVIDER: protocol ? "" : "simulated", OPENAI_API_KEY: "", OPENAI_MODEL: "",
        NEXT_TELEMETRY_DISABLED:"1", VIZAO_MCP_ENABLED:"true", VIZAO_BASE_URL:mcpBase,
        VIZAO_MCP_ALLOWED_ORIGINS:mcpBase, VIZAO_MCP_CALLS_PER_MINUTE:"60",
        VIZAO_MCP_TOKEN_SHA256:createHash("sha256").update(mcpToken).digest("hex"),
        VIZAO_MCP_EXPIRES_AT:new Date(Date.now()+7200000).toISOString(),
        VIZAO_MCP_SCOPES:"diagrams:read,diagrams:write",
        ...(protocol ? {NODE_OPTIONS:"--import ./scripts/mcp-egress.mjs",MCP_EGRESS_MARKER:marker}:{}),
        ...overrides },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitReady(server);
  }
  await start();
  if (protocol) {
    const { exercise } = await import("./mcp-protocol.mjs");
    await exercise(mcpToken, mcpBase, start);
    if (readFileSync(marker, "utf8").includes("blocked")) throw new Error("Unexpected external connection");
    console.log("MCP non-registry external TCP attempts: 0 (registry also blocked)");
  } else {
    const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
    await run("npx", ["playwright", "test", ...process.argv.slice(2)], {
      env: {
        ...process.env,
        E2E_MCP_TOKEN: mcpToken,
        E2E_BASE_URL: `http://127.0.0.1:${port}`,
        E2E_MONGODB_URI: uri,
        ...(browsers ? { PLAYWRIGHT_BROWSERS_PATH: browsers } : {}),
      },
    });
  }
  exitCode = 0;
} finally {
  if (server?.pid) {
    try { process.kill(-server.pid, "SIGTERM"); } catch { /* already stopped */ }
  }
  if (uri) deleted = await cleanupValidation(uri).catch((error) => error.message);
  await runQuiet("docker", ["stop", containerName]).catch(() => undefined);
  const devServerStillUp = await listening("127.0.0.1", 3000);
  console.log(JSON.stringify({
    isolatedDatabase: validationDatabase,
    testUserCanAccessPrimaryDatabase: restrictedUserVerified ? false : null,
    deletedValidationDocuments: deleted,
    developmentServerPort3000: { before: devServerUp, after: devServerStillUp },
  }));
  if (devServerUp && !devServerStillUp) exitCode = 1;
}
process.exit(exitCode);
