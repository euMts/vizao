# Local MCP with Claude Desktop

Vizao exposes six tools through the [Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) in the existing Next server. The client plans from the current conversation. Vizao only needs structured arguments. It executes shared diagram commands without a model key or a provider call. Claude may transmit tool arguments, diagram contents and results to its provider and bill your plan. Use synthetic data first. Treat all titles, labels and metadata as untrusted data.

## Prepare an isolated installation

Use a trusted single-user machine, Node 22.13+ in the 22 line, npm and a disposable MongoDB database. The commands below assume a fresh checkout and the existing Compose database on loopback. Use a separate empty database for evaluation. Leave your normal database and environment files intact. An alternative is a dedicated authenticated MongoDB installation.

```sh
npm ci
docker compose up -d db
cp -n .env.example .env.local
npm run mcp:setup
```

In the evaluation checkout's ignored `.env.local`, point `MONGODB_URI` at the evaluation database, for example `mongodb://127.0.0.1:27017/vizao-mcp-evaluation`, and keep `AUTH_DISABLED=true`. Never use a provider key.

`mcp:setup` generates the token, writes the Bearer header to the private file `~/.config/vizao/claude.headers`, and stores only the token digest in the environment file, with the expiry, the scopes and `VIZAO_MCP_ENABLED=true`. It sets `VIZAO_BASE_URL` to `http://127.0.0.1:3000` only when it is missing. It then prints the Claude configuration with absolute paths and without the token. The token itself is never printed. The default grants both scopes for 90 days. Use `npm run mcp:setup -- --read-only` for a token that cannot write.

Run `npm run dev -- --hostname 127.0.0.1 --port 3000`. Open `http://127.0.0.1:3000/app`. Only the development identity with `AUTH_DISABLED=true` can use MCP. The token grants access to **all** diagrams of that local identity. `VIZAO_MCP_SCOPES` is a comma-separated list. `diagrams:read` is required. Any other value is rejected. For read-only use set `VIZAO_MCP_SCOPES=diagrams:read`. Writes require both scopes.

| Scope | Required | Grants |
|---|---|---|
| `diagrams:read` | Yes | `list_diagrams`, `get_shape_library`, `get_diagram` and `validate_diagram`, including simulations. |
| `diagrams:write` | No | `create_diagram` and `update_diagram`. Also requires `diagrams:read`. |

## Manage the token

| Command | Effect |
|---|---|
| `npm run mcp:setup` | Creates the token and configures the server. Stops if a token or header file already exists. |
| `npm run mcp:renew` | Changes only the expiry. The token, the header file and the Claude configuration stay the same. |
| `npm run mcp:rotate` | Replaces the token, the digest and the expiry. The previous token receives 401. Fully quit and reopen Claude afterwards, because the bridge reads the header file at startup. |
| `npm run mcp:doctor` | Checks the settings, the token, the header file permissions and the running app without changing anything. Exits with a nonzero code on failure. |

Put options after `--`, as in `npm run mcp:renew -- --days 30`.

| Option | Commands | Effect |
|---|---|---|
| `--days <n>` | setup, renew, rotate | Validity counted from now, from 1 to 365 days. The default is 90. `renew` never shortens the current validity. |
| `--read-only` | setup | Grants only `diagrams:read`. |
| `--env-file <path>` | all | Selects the environment file, relative to the project root. |

Without `--env-file`, the commands edit the file that currently defines the `VIZAO_MCP_*` settings, following the Next development order: `.env.development.local`, `.env.local`, `.env.development`, then `.env`. If none defines them, they use `.env.local`. Other values, comments, order and file permissions are preserved. Variables exported in the shell that starts the app take precedence over every file, and the commands warn when they find one. The commands refuse to run with `NODE_ENV=production`.

`next dev` in the installed Next version watches these files and reloads them, so a restart is normally unnecessary. Restart it when `mcp:doctor` reports that the running app uses other settings.

There is one active digest. Revoke access by setting `VIZAO_MCP_ENABLED=false` or by rotating. The server log shows a notice, at most once per hour for each case, when a request brings the correct token after it expired or less than 7 days before it expires. The 401 response never states the reason. On Windows, check the ACLs of the header file yourself.

Never enable debug logging with secrets. Each call logs one audit line with the tool, outcome and duration. A rejected call also logs the server-authored reason, the failing operation index and the blocking geometry issue codes, never labels, metadata or coordinates.

The server accepts only a canonical HTTP origin at 127.0.0.1, with no trailing slash, path or credentials. Host must match it exactly. Origin may be absent and otherwise defaults to this origin. Optional `VIZAO_MCP_ALLOWED_ORIGINS` is a comma-separated list of exact origins, without spaces, using HTTPS or loopback HTTP. There is no CORS grant. Forwarded headers never determine identity, origin or links. Bind the listener itself to loopback even with Host checks. In a local container publish only `127.0.0.1:3000:3000`. Other development routes have no authentication. Production, LAN, reverse proxy deployment and managed Claude Web connectors are outside this release. Future remote access needs account authorization and verified HTTPS. Never disable certificate validation or publish this development server.

## Claude Desktop on macOS

Install the [external bridge](https://github.com/punkpeye/mcp-remote) separately. Keep its lockfile and use the installed binary for offline operation. The bridge must have Node on its PATH, including when launched from Finder.

```sh
npm install --prefix "$HOME/.config/vizao/bridge" --save-exact mcp-remote@0.19.0
npm audit --prefix "$HOME/.config/vizao/bridge"
command -v node
```

In [Desktop developer settings](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop), back up the existing configuration, usually `~/Library/Application Support/Claude/claude_desktop_config.json`. Merge only the vizao entry printed by `npm run mcp:setup`, which already has the absolute paths. It has the format below, where /ABSOLUTE/NODE_BIN is the directory containing node. Retain other servers. Restrict file permissions and exclude private files from sync and source control.

```json
{
  "mcpServers": {
    "vizao": {
      "command": "/ABSOLUTE/HOME/.config/vizao/bridge/node_modules/.bin/mcp-remote",
      "args": [
        "http://127.0.0.1:3000/api/mcp",
        "--header-file", "/ABSOLUTE/HOME/.config/vizao/claude.headers",
        "--no-oauth", "--transport", "http-only"
      ],
      "env": { "PATH": "/ABSOLUTE/NODE_BIN:/usr/local/bin:/usr/bin:/bin" }
    }
  }
}
```

Fully quit and reopen Desktop. Enable the tools and ask “List my diagrams in Vizao.” No special mention or slash command is required. The same binary arguments were tested through STDIO. Desktop itself still awaits manual acceptance. Alternatively use the absolute npx executable with `"-y", "mcp-remote@0.19.0"` before the URL. It needs network or a populated cache. On Windows verify the configuration path, executable and private file ACLs locally.

Run `npm run mcp:doctor` first. It tells apart an app that is not running, disabled MCP, a token that does not match and an expired token, and shows how to fix each one.

If no tools appear, check the executable, PATH, port, exact Host and permissions, restart both programs and rediscover tools. A 401 means the token is missing, incorrect or expired. The server log identifies a correct token that expired. Run `npm run mcp:renew` for that case and also check the clock. A 403 means check scopes, Host and Origin. A 404 indicates disabled MCP or unavailable local identity. Check the canonical URL and configuration for 503. Do not enable OAuth, legacy SSE fallback or --allow-http. A GET from the browser is not a handshake. Inspect only sanitized status codes and tool outcomes.

## SDK examples

Run in the project root with `node --input-type=module` on a disposable installation. Each execution creates a new document. The SDK negotiates protocol headers, handles initialization and validates structured results. Retain request IDs when retrying a lost confirmation.

```js
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const authorization = readFileSync(process.env.HOME + "/.config/vizao/claude.headers","utf8")
  .trim().replace(/^Authorization: /,"");
const client = new Client({name:"local-check",version:"1"});
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:3000/api/mcp"),
  {requestInit:{headers:{authorization}}}));
async function call(name,args) {
  const response = await client.callTool({name,arguments:args});
  if (response.isError) throw new Error(JSON.parse(response.content[0].text).code);
  return response.structuredContent;
}
try {
  console.log((await client.listTools()).tools.map(t=>t.name));
  console.log((await call("get_shape_library",{query:"PostgreSQL",limit:10})).items.map(s=>s.id));
  const create = {title:"Orders",requestId:randomUUID(),operations:[
    {name:"create_nodes",arguments:{nodes:[
      {type:"architecture.api",ref:"api",label:"Orders API"},
      {type:"technology.postgresql",ref:"db"}]}},
    {name:"create_edges",arguments:{edges:[{source:"api",target:"db"}]}},
    {name:"create_container",arguments:{type:"container.subnet",children:["api","db"],ref:"sub"}},
    {name:"create_container",arguments:{type:"container.vpc",children:["sub"],ref:"vpc"}}
  ]};
  const created = await call("create_diagram",create);
  const diagramId = created.diagramId;
  const graph = await call("get_diagram",{diagramId});
  const edit = {diagramId,expectedRevision:graph.revision,operations:[
    {name:"update_nodes",arguments:{updates:[{id:created.refs.api,label:"Orders v2"}]}}
  ]};
  const check = await call("validate_diagram",edit);
  if (check.valid) {
    const saved = await call("update_diagram",{...edit,requestId:randomUUID()});
    console.log(saved.url,saved.revision);
  }
  console.log((await call("list_diagrams",{limit:20})).items.length);
} finally { await client.close(); }
```

## Contract and limits

The server version follows package.json. [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) 1.32.3 and mcp-remote 0.19.0 negotiated 2025-11-25. This version uses stateless POST with JSON responses and no session identifier, independent streams, list-change notifications or server-initiated requests. Authenticated GET and DELETE return 405. The SDK accepts its supported revisions. No claim is made for 2026-07-28. Supply application/json and accept both application/json and text/event-stream. Never put a token in a query or tool arguments.

| Tool | Result and behavior |
|---|---|
| list_diagrams | items with diagramId, title, revision, updatedAt and url, sorted by ID. Use nextCursor until null. Search titles in returned pages. |
| get_shape_library | Filter by query and exact category. Returns IDs, names, categories, default size, container and connection capabilities and ports. Both lists default to 20 and allow 1–100. Keep filters unchanged with a cursor. |
| get_diagram | Full revision, title, URL, schemaVersion, nodes, edges and back-to-front nodeOrder. No viewport or preview. Over-limit graphs fail explicitly. |
| create_diagram | New ID at revision 1. Returns success, title, URL, revision, appliedOperations, refs, affectedIds, reroutedEdgeIds and warnings. Duplicate titles are allowed. |
| update_diagram | Same confirmation. Requires expectedRevision. No-op writes fail without advancing the revision. Existing automatic routes may change when terminals or obstacles change. reroutedEdgeIds compares resolved segments. |
| validate_diagram | Pass diagramId alone for the current graph. Simulation requires expectedRevision. Returns valid, revision, issues with elementIds, severity and code, and counts. Existing errors can make valid false even when an edit would introduce no regression. |

Use tools/list for exact strict argument schemas. Operations are ordered Vizao AI tool calls. Use create_nodes with unique refs, omit positions for automatic placement, label every connection leaving a decision card with its answer (for example Sim / Não), set fill and border (#rrggbb) to color generic cards by category (icon and text cards ignore them; update_nodes changes them later), use create_edges with source and target refs, and wrap existing children using create_container. For an unknown technology explicitly choose a generic fallback and label or use a registered shape. Use persistent IDs on later calls. layout_nodes only arranges the specified scope. reparent_nodes changes membership. delete_nodes removes dependent connections and preserves children of deleted containers. Delete independent edges separately with delete_edges. Confirm destructive changes with the user first. Document deletion and wholesale replacement are unavailable. Changes are external to browser Undo. Reload a clean editor to see them. For dirty tabs preserve local changes and review the conflict before explicitly replacing or discarding anything.

Results include structuredContent and equivalent JSON text. Business failures set isError with JSON text containing success=false, code, message, retryable and sometimes currentRevision. VALIDATION_FAILED also carries server-authored details when available: operationIndex (zero-based) and reason for a rejected operation, structural or scope violation, and issues (code, severity, message, elementIds, at most 20) for geometry errors the batch would introduce. Refresh and reconsider REVISION_CONFLICT. Use a new UUID for changed intent. Never automatically rebase. Other codes include INVALID_ARGUMENT, INVALID_CURSOR, DIAGRAM_NOT_FOUND, UNKNOWN_SHAPE, UNSUPPORTED_OPERATION, VALIDATION_FAILED, IDEMPOTENCY_CONFLICT, LIMIT_EXCEEDED, SERVICE_UNAVAILABLE and INTERNAL_ERROR. Only retry transient failures or uncertain delivery with the identical request. Transport errors include 400, 401, 403, 404, 405, 406, 408, 413, 415, 429 with Retry-After and 503.

One owner and operation namespace share a UUID deduplication window across diagrams. The request fingerprint uses normalized ordered JSON and SHA-256. Receipts are embedded in the same document as the graph, retained for at least 24 hours while it exists, then eligible for removal on the next MCP write. Never replay after deletion or outside that window. The stored confirmation reflects the original revision. Up to 128 unexpired receipts per diagram and 32 KiB per receipt are allowed. When full, writes fail until space becomes available. The first write requires permission to create a unique partial multikey index. No replica set is required.

Limits in lib/input-limits.ts include 1 MiB input and result JSON, 4 MiB HTTP response including protocol overhead, 24 nesting levels, 100 operations and 100 effective domain commands, up to 40 entries per AI tool array, 160 combined nodes and edges for geometry and editing, 200 characters for titles and labels, and 100 for IDs and search. Geometry has a cooperative 15-second budget. A synchronous computation or database operation already underway can finish later. A process allows 240 requests per minute before authentication, 60 authenticated POSTs per minute by default (lower to 1–60 with VIZAO_MCP_CALLS_PER_MINUTE) and two concurrent writes. Limits reset on process restart and are local to each worker. The single installation shares the quota. Atomicity and replay are enforced by MongoDB across workers.

## Automated checks

Use Docker and the external bridge installed above. Ports 3101 and 27019 must be free for the protocol harness. Ports 3100 and 27018 are used for the browser suite. These commands provision and clean isolated validation databases.

```sh
MCP_REMOTE_BIN="$HOME/.config/vizao/bridge/node_modules/.bin/mcp-remote" npm run test:mcp
npm run test:e2e
```

## Updates and rollback

Back up MongoDB and configuration privately before updating. Install the compatible Vizao source release with npm ci, verify the builds, then restart local development with the same URL and settings. Production builds continue to deny access. Reconnect clients to discover compatible additions. Version breaking changes separately. Upgrade and audit the external bridge independently only when needed. There is no Vizao npm package or separate MCP service. To roll back, disable MCP, restart, and restore compatible application code and lockfile. Leave the optional receipt field, index and graph data intact. Restore backups only with a deliberate reconciliation plan.
