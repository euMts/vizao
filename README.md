<h2 align="center"><a href="https://vizao.com.br">Vizao</a></h2>

<h5 align="center">Open-source diagramming for curious minds.</h5>

Vizao is an open-source visual editor for structured diagrams. The first version lets you build diagrams manually with rectangles, port connections, and editable orthogonal routes.

## Run locally

Use Node.js 22.13 or later in the Node.js 22 release line, npm, and Docker with Compose. From the repository root:

```bash
npm ci
cp .env.example .env.local
docker compose up -d db
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The root redirects to `/app`. Add rectangles, select elements to open their properties, and drag between ports to connect them. In the connection properties, choose **Manual orthogonal** to edit, insert, or remove waypoints. Open **Geometry** to inspect overlaps, crossings, and clearance.

`MONGODB_URI` stays on the server and can point to an external MongoDB instance in place of Compose. The local Compose service binds to `127.0.0.1` and stores data in a named volume. The example URI uses an unauthenticated database for local development.

The editor and API only grant access in development with the server setting `AUTH_DISABLED=true`. `npm start` serves the production build with editor access denied, including when that variable is set. Real authentication is required before production use.

## Geometry and saving

The versioned JSON model uses logical canvas units starting at the top left. Nodes store their top-left position and explicit dimensions. Edges reference node and port IDs, with manual waypoints stored in canvas coordinates. Pan and zoom affect the viewport. Rendering and diagnostics share the same resolved line segments. Automatic routes are deterministic and may pass through obstacles.

The editor autosaves one initial diagram per owner to MongoDB. It keeps pending edits in the open tab after a save failure and offers retry. If another tab has already saved a newer revision, replacement requires confirmation. Save requests have a 1 MiB JSON limit.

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
