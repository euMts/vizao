<h2 align="center">Vizao</h2>

<h5 align="center">Open-source diagramming for curious minds.</h5>

<p align="center">
  <a href="https://www.buymeacoffee.com/euMts">
    <img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=flat&amp;logo=buymeacoffee&amp;logoColor=black" alt="Buy Me a Coffee">
  </a>
</p>

Vizao is an open-source visual editor for structured diagrams. It is at an early stage and currently runs for local development only.

- Keep several diagrams in a dashboard, with search, rename, duplicate, and delete.
- Draw with basic, flowchart, and symbol shapes, text, containers, and [shape packs](docs/shape-packs.md) for AWS, databases, DevOps, languages, messaging, networking, observability, and software architecture.
- Connect cards with straight, curved, or orthogonal routes, and edit the route by hand when needed.
- Check overlaps, crossings, and clearance in the **Geometry** panel.
- Export the diagram with **Download PNG**.
- Optionally edit diagrams by chat with the built-in assistant, or from Claude Desktop through the [local MCP server](docs/mcp.md).

## Architecture

![Vizao architecture: browser editor, Next.js routes and modules, MongoDB, OpenAI, and the local MCP bridge with its token commands](docs/images/vizao.webp)

This diagram was generated automatically by Claude through the [Vizao MCP server](docs/mcp.md), then exported from the Vizao editor with **Download PNG**. Its editable source is [vizao.json](docs/images/vizao.json); see [how to restore it](docs/development.md#readme-diagram). See the [architecture notes](docs/architecture.md) for details.

## Run locally

Use Node.js 22.13 or later in the Node.js 22 release line, npm, and Docker with Compose. From the repository root:

```bash
npm ci
cp .env.example .env.local
docker compose up -d db
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The root redirects to the dashboard at `/app`, where you create or open a diagram. In the editor, add shapes or text, select elements to open their properties, and drag between ports to connect them. In the connection properties, choose **Manual orthogonal** to edit, insert, or remove waypoints. Open **Geometry** to inspect overlaps, crossings, and clearance.

`MONGODB_URI` stays on the server and can point to an external MongoDB instance in place of Compose. The local Compose service binds to `127.0.0.1` and stores data in a named volume. The example URI uses an unauthenticated database for local development.

The editor and API only grant access in development with the server setting `AUTH_DISABLED=true`. `npm start` serves the production build with editor access denied, including when that variable is set. Real authentication is required before production use.

The diagram assistant is off unless `AI_ENABLED=true`. It uses the official OpenAI SDK from the server, with `OPENAI_API_KEY` and `OPENAI_MODEL`. Those values are not exposed to the browser. With the assistant on, messages and the relevant diagram context are sent to OpenAI. The editor keeps working when the assistant is off or misconfigured; the chat explains that it is unavailable. Each successful change is one Undo step. Redo repeats that local change and does not call OpenAI again. Automated tests use a simulated provider and do not call OpenAI.

The optional [local MCP server](docs/mcp.md) lets Claude Desktop and other Streamable HTTP clients edit diagrams with a dedicated installation token. It is disabled by default. The MCP path uses the deterministic editor commands without calling a model.

## Geometry and saving

The versioned JSON model uses logical canvas units starting at the top left. Nodes store their top-left position and explicit dimensions. Edges reference node and port IDs, with manual waypoints stored in canvas coordinates. Pan and zoom affect the viewport. Rendering and diagnostics share the same resolved line segments. Automatic routes are deterministic. New connections route around cards when a safe path exists, and **Geometry** reports the conflicts that remain.

Each owner can have many diagrams, and the editor autosaves the open one to MongoDB. It keeps pending edits in the open tab after a save failure and offers retry. If another tab has already saved a newer revision, replacement requires confirmation. Save requests have a 1 MiB JSON limit.

## Checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

These checks can run without a MongoDB connection.

## Documentation and contributions

- [Development guide](docs/development.md)
- [Architecture](docs/architecture.md)
- [Self-hosting guide](docs/self-hosting.md)
- [Contributing guide](CONTRIBUTING.md)
- [Security policy](SECURITY.md)

## License

Vizao is licensed under the [MIT License](LICENSE).
