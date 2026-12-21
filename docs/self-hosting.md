# Self-hosting

The current dashboard and editor are available for local development. Production builds deny access to the dashboard, editor, and diagram API until real authentication is added.

## Local database

Run the database independently of Next.js:

```bash
docker compose up -d db
```

The Compose service exposes MongoDB on `127.0.0.1:27017`, runs a health check, and uses a named volume. This local service runs without database credentials. An external MongoDB instance can be configured with the server-only `MONGODB_URI`. See the [development guide](development.md) for editor setup.

## Production build

```bash
npm ci
npm run build
npm start -- --hostname 127.0.0.1
```

A database connection is unnecessary for the build. `AUTH_DISABLED=true` cannot grant access under `npm start`. When authentication becomes available, use a MongoDB instance with credentials, supply them at runtime, and keep data, backups, and volumes out of version control.

The assistant is optional. Set `AI_ENABLED=true`, `AI_PROVIDER=openai`, `OPENAI_API_KEY`, and `OPENAI_MODEL` in the server environment. The recommended model is `gpt-5.4-nano`. The key is read only on the server. Requests send the conversation and a structured view of the open diagram to OpenAI, and OpenAI usage is billed to that key. Limits for tool calls, output tokens, and timeout are the `AI_MAX_TOOL_CALLS`, `AI_MAX_OUTPUT_TOKENS`, and `AI_REQUEST_TIMEOUT_MS` variables. Each diagram permits one assistant run at a time. `AI_PROVIDER=simulated` is for the local test suite and stays unavailable in production. There is no hosted Vizao account or shared key.

## Local MCP integration

Follow the [MCP setup and rollback guide](mcp.md) for the six tools at `/api/mcp`. The endpoint requires a dedicated token and the development identity. Bind Next to 127.0.0.1. The rest of the development app has no login, so exposing it through a tunnel, public port or remote connector would also expose unprotected routes. The MongoDB service and published ports are unchanged. Production access remains disabled.
