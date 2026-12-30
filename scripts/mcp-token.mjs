import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs, parseEnv } from "node:util";
import { inputLimits } from "../lib/input-limits.ts";
import { invalidSettings, tokenPattern } from "../modules/mcp/config.ts";

const limits = inputLimits.mcpToken;
const day = 86_400_000;
const defaultBase = "http://127.0.0.1:3000";
// Next development load order, highest precedence first.
const layerNames = [".env.development.local", ".env.local", ".env.development", ".env"];
const usage = `Usage: npm run mcp:<setup|renew|rotate|doctor> -- [options]
  --days <n>         Validity from ${limits.minDays} to ${limits.maxDays} days, default ${limits.defaultDays} (setup, renew, rotate)
  --read-only        Grant only diagrams:read (setup)
  --env-file <path>  Environment file, relative to the project root`;
const commandOptions = {
  setup: ["days", "read-only", "env-file"],
  renew: ["days", "env-file"],
  rotate: ["days", "env-file"],
  doctor: ["env-file"],
};

/** An expected failure. Its message is printed as is, so it must never contain a token or a rejected value. */
class Stop extends Error {}

function parseCommand(args, env) {
  // Without the "--" separator npm keeps the options for itself and the command would ignore them.
  if (["days", "read_only", "env_file"].some((name) => env[`npm_config_${name}`]))
    throw new Stop(`Put "--" before the options.\n${usage}`);
  const [command, ...rest] = args;
  if (!Object.hasOwn(commandOptions, command ?? "")) throw new Stop(`Unknown command.\n${usage}`);
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: { days: { type: "string" }, "read-only": { type: "boolean" }, "env-file": { type: "string" } },
    }));
  } catch {
    throw new Stop(`Unknown or incomplete argument.\n${usage}`);
  }
  if (Object.keys(values).some((name) => !commandOptions[command].includes(name)))
    throw new Stop(`This option does not apply to mcp:${command}.\n${usage}`);
  const days = values.days === undefined ? limits.defaultDays : /^\d+$/.test(values.days) ? Number(values.days) : NaN;
  if (!(days >= limits.minDays && days <= limits.maxDays))
    throw new Stop(`--days must be an integer from ${limits.minDays} to ${limits.maxDays}.`);
  const envFile = values["env-file"];
  if (envFile !== undefined && (!envFile.trim() || envFile.length > limits.maxPathLength))
    throw new Stop("--env-file must be a valid path.");
  return { command, days, envFile, readOnly: values["read-only"] ?? false };
}

function readOptional(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** Reads the environment files as `next dev` does and picks the one to edit. */
function loadEnvironment(root, envFile) {
  const custom = envFile === undefined ? undefined : resolve(root, envFile);
  const directory = custom ? dirname(custom) : root;
  const paths =
    custom && !layerNames.includes(basename(custom)) ? [custom] : layerNames.map((name) => join(directory, name));
  const files = paths.map((path) => {
    const text = readOptional(path) ?? "";
    return { path, text, values: { ...parseEnv(text) } };
  });
  const target = custom
    ? files.find((file) => file.path === custom)
    : (files.find((file) => Object.keys(file.values).some((key) => key.startsWith("VIZAO_MCP_"))) ??
      files.find((file) => basename(file.path) === ".env.local"));
  return { files, target, values: Object.assign({}, ...files.map((file) => file.values).reverse()) };
}

/** Changes only the given keys, keeping comments, order, line endings and every other value. */
function editEnvironment({ files, target }, changes) {
  for (const file of files.slice(0, files.indexOf(target))) {
    const key = Object.keys(changes).find((name) => Object.hasOwn(file.values, name));
    if (key)
      throw new Stop(`${file.path} also defines ${key} and takes precedence over ${target.path}. Remove it there or choose that file with --env-file.`);
  }
  const eol = target.text.includes("\r\n") ? "\r\n" : "\n";
  let text = target.text;
  for (const [key, value] of Object.entries(changes)) {
    const line = new RegExp(
      `^([ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=[ \\t]*)(?:"[^"\\r\\n]*"|'[^'\\r\\n]*'|\`[^\`\\r\\n]*\`|[^#\\r\\n]*?)([ \\t]*(?:#.*)?)$`,
      "gm",
    );
    let found = false;
    text = text.replace(line, (_match, head, tail) => {
      found = true;
      return head + value + tail;
    });
    if (!found) text += `${text && !text.endsWith("\n") ? eol : ""}${key}=${value}${eol}`;
  }
  // Unusual syntax, such as a multiline value that contains one of the keys, is left for a manual edit.
  if (!isDeepStrictEqual({ ...parseEnv(text) }, { ...target.values, ...changes }))
    throw new Stop(`${target.path} has syntax that cannot be edited safely. No file was changed.`);
  return text;
}

/** Writes beside the destination and renames, so readers never see a partial file. */
function replaceFile(path, text, mode) {
  const destination = existsSync(path) ? realpathSync(path) : path;
  // The name matches the .env* rule in .gitignore.
  const temporary = join(dirname(destination), `.env.mcp-${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
    chmodSync(temporary, mode);
    renameSync(temporary, destination);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function writeEnvironment(path, text) {
  replaceFile(path, text, existsSync(path) ? statSync(path).mode & 0o777 : 0o600);
}

/** Stores a new token as one unit: if the environment file cannot be written, the header file goes back. */
function storeToken(headerPath, token, envPath, envText) {
  const previous = readOptional(headerPath);
  mkdirSync(dirname(headerPath), { recursive: true, mode: 0o700 });
  replaceFile(headerPath, `Authorization: Bearer ${token}\n`, 0o600);
  try {
    writeEnvironment(envPath, envText);
  } catch (error) {
    try {
      if (previous === undefined) rmSync(headerPath);
      else replaceFile(headerPath, previous, 0o600);
    } catch {
      throw new Stop(`Could not write ${envPath} nor restore ${headerPath}. Fix the file permissions and run npm run mcp:rotate.`);
    }
    throw error;
  }
}

const sha256 = (token) => createHash("sha256").update(token).digest("hex");
const headerToken = (text) => /^Authorization: Bearer (\S+)\s*$/i.exec(text ?? "")?.[1];

function clientConfig(home, headerPath, base, platform) {
  const windows = platform === "win32";
  const bridge = join(home, ".config", "vizao", "bridge", "node_modules", ".bin", windows ? "mcp-remote.cmd" : "mcp-remote");
  const node = dirname(process.execPath);
  return {
    mcpServers: {
      vizao: {
        command: bridge,
        args: [`${base}/api/mcp`, "--header-file", headerPath, "--no-oauth", "--transport", "http-only"],
        env: { PATH: windows ? node : `${node}:/usr/local/bin:/usr/bin:/bin` },
      },
    },
  };
}

function issueToken(context) {
  const { command, days, readOnly, environment, headerPath, home, platform, now, out } = context;
  const { target, values } = environment;
  const configured = Boolean(values.VIZAO_MCP_TOKEN_SHA256);
  const hasHeader = existsSync(headerPath);
  if (command === "setup" && (configured || hasHeader))
    throw new Stop(
      `MCP already has ${configured ? "a configured token" : `a header file at ${headerPath}`}. ` +
        (configured && hasHeader ? "Run npm run mcp:renew to extend it or npm run mcp:rotate to replace it." : "Run npm run mcp:rotate to replace it."),
    );
  if (command === "rotate" && !configured && !hasHeader)
    throw new Stop("MCP is not configured. Run npm run mcp:setup.");

  const token = randomBytes(32).toString("base64url");
  const changes = {
    VIZAO_MCP_TOKEN_SHA256: sha256(token),
    VIZAO_MCP_EXPIRES_AT: new Date(now() + days * day).toISOString(),
  };
  if (!configured) {
    // Also reached by rotate when only a leftover header file exists, which setup refuses to overwrite.
    changes.VIZAO_MCP_ENABLED = "true";
    if (command === "setup" || !values.VIZAO_MCP_SCOPES)
      changes.VIZAO_MCP_SCOPES = readOnly ? "diagrams:read" : "diagrams:read,diagrams:write";
    if (!values.VIZAO_BASE_URL) changes.VIZAO_BASE_URL = defaultBase;
  }
  const settings = { ...values, ...changes };
  if (!configured && invalidSettings(settings).includes("VIZAO_BASE_URL"))
    throw new Stop(`VIZAO_BASE_URL must look like ${defaultBase}, without a trailing slash. Fix it and run this command again.`);

  storeToken(headerPath, token, target.path, editEnvironment(environment, changes));
  out(`${command === "setup" ? "MCP configured" : "Token replaced"} in ${target.path}.`);
  out(`Header file: ${headerPath}`);
  out(`Scopes: ${invalidSettings(settings).includes("VIZAO_MCP_SCOPES") ? "invalid, run npm run mcp:doctor" : settings.VIZAO_MCP_SCOPES}`);
  out(`Expires at: ${changes.VIZAO_MCP_EXPIRES_AT}`);
  if (platform === "win32") out("Windows: check that the ACLs of the header file allow only your user.");
  if (settings.AUTH_DISABLED !== "true") out("Warning: MCP also needs AUTH_DISABLED=true in the environment file.");
  if (settings.VIZAO_MCP_ENABLED !== "true") out("Warning: VIZAO_MCP_ENABLED is not true, so MCP stays disabled.");
  if (command === "rotate") {
    out("The previous token no longer works. Fully quit and reopen Claude: the bridge reads the header file at startup.");
    return;
  }
  const config = clientConfig(home, headerPath, settings.VIZAO_BASE_URL, platform);
  if (!existsSync(config.mcpServers.vizao.command))
    out(`\nInstall the bridge first:\n  npm install --prefix "${join(home, ".config", "vizao", "bridge")}" --save-exact mcp-remote@0.19.0`);
  out(`\nMerge this entry into the Claude configuration, then reopen Claude:\n${JSON.stringify(config, null, 2)}`);
}

function renewToken({ days, environment, headerPath, now, out }) {
  const { target, values } = environment;
  const hasHeader = existsSync(headerPath);
  if (!values.VIZAO_MCP_TOKEN_SHA256)
    throw new Stop(`MCP has no configured token. Run npm run mcp:${hasHeader ? "rotate" : "setup"}.`);
  const token = headerToken(readOptional(headerPath));
  if (!token || !tokenPattern.test(token) || sha256(token) !== values.VIZAO_MCP_TOKEN_SHA256)
    throw new Stop("The header file does not match the configured token. Run npm run mcp:rotate.");
  const expires = now() + days * day;
  if (Date.parse(values.VIZAO_MCP_EXPIRES_AT ?? "") >= expires)
    throw new Stop("The token already lasts longer than that. Use a larger --days value. No file was changed.");
  const changes = { VIZAO_MCP_EXPIRES_AT: new Date(expires).toISOString() };
  writeEnvironment(target.path, editEnvironment(environment, changes));
  out(`Token renewed in ${target.path}. The token and the Claude configuration are unchanged.`);
  out(`Expires at: ${changes.VIZAO_MCP_EXPIRES_AT}`);
}

/** Sends one authenticated initialize. The base URL must already be validated as loopback. */
async function probe(base, token, fetcher) {
  try {
    const response = await fetcher(`${base}/api/mcp`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(inputLimits.mcp.timeoutMs),
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "vizao-doctor", version: "1" } },
      }),
    });
    const body = response.status === 200 ? await response.json().catch(() => null) : null;
    return { status: response.status, vizao: body?.result?.serverInfo?.name === "vizao" };
  } catch (error) {
    return { status: error?.name === "TimeoutError" ? "timeout" : "offline" };
  }
}

async function diagnose({ environment, headerPath, platform, now, out, fetcher }) {
  const { target, values } = environment;
  let failures = 0;
  const ok = (message) => out(`ok    ${message}`);
  const warn = (message, fix) => out(`warn  ${message}\n      Fix: ${fix}`);
  const fail = (message, fix) => {
    failures++;
    out(`FAIL  ${message}\n      Fix: ${fix}`);
  };
  const edit = (setting) => `set ${setting} in ${target.path}`;
  const invalid = new Set(invalidSettings(values));
  const headerText = readOptional(headerPath);
  const token = headerToken(headerText);
  const validToken = token !== undefined && tokenPattern.test(token);
  const configured = Boolean(values.VIZAO_MCP_TOKEN_SHA256);
  const base = invalid.has("VIZAO_BASE_URL") ? undefined : values.VIZAO_BASE_URL;
  out(`Environment file: ${target.path}`);

  if (values.AUTH_DISABLED === "true") ok("The local development identity is enabled.");
  else fail("AUTH_DISABLED is not true, so the local identity is unavailable.", edit("AUTH_DISABLED=true"));

  const enabled = values.VIZAO_MCP_ENABLED === "true";
  if (enabled) ok("MCP is enabled.");
  else if (configured) fail("MCP is disabled.", edit("VIZAO_MCP_ENABLED=true"));
  else fail("MCP is disabled and has no token.", `npm run mcp:${headerText === undefined ? "setup" : "rotate"}`);

  if (base) ok("The base URL is valid.");
  else fail("VIZAO_BASE_URL is missing or is not a canonical http://127.0.0.1 origin.", edit(`VIZAO_BASE_URL=${defaultBase}`));
  if (invalid.has("VIZAO_MCP_ALLOWED_ORIGINS"))
    fail("VIZAO_MCP_ALLOWED_ORIGINS has an invalid origin.", `remove it from ${target.path} or list exact origins, without spaces`);
  if (invalid.has("VIZAO_MCP_CALLS_PER_MINUTE"))
    fail("VIZAO_MCP_CALLS_PER_MINUTE is invalid.", edit(`VIZAO_MCP_CALLS_PER_MINUTE=${inputLimits.mcp.maxCalls}`));

  let matches = false;
  let expired = false;
  if (!configured) {
    if (enabled) fail("No token is configured.", `npm run mcp:${headerText === undefined ? "setup" : "rotate"}`);
  } else {
    if (invalid.has("VIZAO_MCP_SCOPES"))
      fail("VIZAO_MCP_SCOPES is missing or invalid.", edit("VIZAO_MCP_SCOPES=diagrams:read,diagrams:write"));
    else ok(`Scopes: ${values.VIZAO_MCP_SCOPES}.`);

    matches = validToken && sha256(token) === values.VIZAO_MCP_TOKEN_SHA256;
    if (invalid.has("VIZAO_MCP_TOKEN_SHA256")) fail("The configured token digest is malformed.", "npm run mcp:rotate");
    else if (headerText === undefined) fail(`The header file ${headerPath} does not exist.`, "npm run mcp:rotate");
    else if (!validToken) fail("The header file does not hold one valid Authorization line.", "npm run mcp:rotate");
    else if (!matches) fail("The token in the header file does not match the configured digest.", "npm run mcp:rotate");
    else ok("The header file matches the configured token.");

    const renewal = `npm run mcp:${matches ? "renew" : "rotate"}`;
    const expires = Date.parse(values.VIZAO_MCP_EXPIRES_AT ?? "");
    const remaining = expires - now();
    expired = remaining <= 0;
    if (invalid.has("VIZAO_MCP_EXPIRES_AT")) fail("VIZAO_MCP_EXPIRES_AT is missing or invalid.", renewal);
    else if (expired) fail(`The token expired at ${new Date(expires).toISOString()}.`, renewal);
    else if (remaining < limits.warnDays * day) warn(`The token expires at ${new Date(expires).toISOString()}.`, renewal);
    else ok(`The token expires at ${new Date(expires).toISOString()}, in ${Math.floor(remaining / day)} days.`);
  }

  if (headerText !== undefined) {
    if (platform === "win32") warn("File modes do not apply on Windows.", `check that the ACLs of ${headerPath} allow only your user`);
    else if (statSync(headerPath).mode & 0o077) fail("Other users can access the header file.", `chmod 600 "${headerPath}"`);
    else ok("The header file is private.");
  }

  if (!base || !validToken) {
    out("skip  Connection test: it needs a valid base URL and header file.");
    return failures ? 1 : 0;
  }
  const { status, vizao } = await probe(base, token, fetcher);
  const start = `npm run dev -- --hostname 127.0.0.1 --port ${new URL(base).port || 80}`;
  const restart = `stop the app and start it again with ${start}`;
  const explained = failures > 0;
  if (status === 200 && vizao) ok("The app accepted an authenticated connection.");
  else if (status === "offline") fail(`The app is not running at ${base}.`, start);
  else if (status === "timeout") fail(`The app at ${base} did not answer in time.`, `wait for it to finish compiling and run npm run mcp:doctor again, or ${restart}`);
  else if (status === 404 && !explained) fail("The running app has MCP disabled, or another app is using this port.", restart);
  else if (status === 401 && !explained) fail("The running app rejected the token, so it is using other settings.", restart);
  else if (status === 503 && !explained) fail("The running app considers its MCP settings invalid.", restart);
  else if (status === 403) fail("The app refused the Host header, so it is using another base URL.", restart);
  else if (status === 429) fail("The app is limiting requests.", "wait one minute and run npm run mcp:doctor again");
  else if ([401, 404, 503].includes(status)) out(`info  The app is running and answered ${status}. Fix the failures above and run npm run mcp:doctor again.`);
  else fail(`Unexpected answer from ${base}. Another app may be using this port.`, `free the port, then run ${start}`);
  return failures ? 1 : 0;
}

/**
 * @param {string[]} [args]
 * @param {{ root?: string, home?: string, env?: Record<string, string | undefined>, platform?: string,
 *   now?: () => number, out?: (line: string) => void, err?: (line: string) => void, fetcher?: typeof fetch }} [options]
 * @returns {Promise<number>} The process exit code.
 */
export async function main(args = process.argv.slice(2), options = {}) {
  const {
    root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    home = homedir(),
    env = process.env,
    platform = process.platform,
    now = Date.now,
    out = console.log,
    err = console.error,
    fetcher = fetch,
  } = options;
  try {
    if (env.NODE_ENV === "production") throw new Stop("The local MCP commands do not run with NODE_ENV=production.");
    const parsed = parseCommand(args, env);
    const headerPath = join(home, ".config", "vizao", "claude.headers");
    const environment = loadEnvironment(root, parsed.envFile);
    const context = { ...parsed, environment, headerPath, home, platform, now, out, fetcher };
    const overrides = Object.keys(env).filter((key) => key.startsWith("VIZAO_MCP_") || key === "VIZAO_BASE_URL");
    if (overrides.length)
      out(`Warning: this shell exports ${overrides.join(", ")}. An app started from it ignores those values in the environment file.`);
    if (parsed.command === "doctor") return await diagnose(context);
    if (parsed.command === "renew") renewToken(context);
    else issueToken(context);
    out("A running next dev reloads the environment file by itself. Check the result with npm run mcp:doctor.");
    return 0;
  } catch (error) {
    err(error instanceof Stop ? error.message : `Could not complete the command (${error?.code ?? "unexpected error"}${error?.path ? ` at ${error.path}` : ""}).`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().then((code) => {
    process.exitCode = code;
  });
