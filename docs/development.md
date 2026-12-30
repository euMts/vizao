# Local development

Use Node.js 22.13 or later in the Node.js 22 release line and npm. Start MongoDB with Docker Compose or set a MongoDB URI from an existing installation.

```bash
npm ci
cp .env.example .env.local
docker compose up -d db
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The app opens the diagram dashboard at `/app`. A diagram opens at `/app/diagrams/[id]`. `MONGODB_URI` and `AUTH_DISABLED` are server-only. Keep local settings in the ignored `.env.local`.

The example `MONGODB_URI` uses the `vizao` database for new setups. Keep the URI that points to your existing database to continue working with saved diagrams.

| Command | Purpose |
| --- | --- |
| `npm ci` | Install dependencies from the lockfile |
| `npm run dev` | Run the development server with hot reload |
| `npm run typecheck` | Generate App Router types and check TypeScript |
| `npm run lint` | Check the project with ESLint |
| `npm test` | Run domain, geometry, and access policy unit tests |
| `npm run test:e2e` | Run the end-to-end suite on Chromium, Firefox, and WebKit against an isolated server and the `vizao-validation` database |
| `npm run test:mcp` | Run the [MCP protocol and bridge checks](mcp.md#automated-checks) using an external mcp-remote 0.19.0 executable |
| `npm run mcp:setup`, `mcp:renew`, `mcp:rotate`, `mcp:doctor` | Configure, extend, replace, and diagnose the [local MCP token](mcp.md#manage-the-token) |
| `npm run build` | Build the app without connecting to MongoDB |
| `npm start` | Serve the production build, with dashboard and editor access denied until real authentication is added |

GitHub Actions runs `npm run lint`, `npm run typecheck`, and `npm test` on every pull request and on pushes to `main`. The workflow is in [`.github/workflows/checks.yml`](../.github/workflows/checks.yml). The build and the end-to-end suite stay local.

See the [architecture notes](architecture.md) for the domain and editor conventions.

Keep automated tests under `tests/` at the repository root. Unit tests match `tests/**/*.test.ts`. End-to-end tests live in `tests/e2e` and match `*.spec.ts`, so `npm test` does not launch a browser.

Install the browsers used by Playwright once:

```bash
npx playwright install chromium firefox webkit
```

`npm run test:e2e` copies the project to an ignored directory and starts `next dev` on `127.0.0.1:3100`. It also starts a temporary MongoDB on `127.0.0.1:27018`, separate from the development database on port 27017. The server and the Playwright seed authenticate as `vizao_e2e`, a user that can read and write only `vizao-validation`. The runner checks that URI, confirms the connection is authenticated as that user, and confirms the same credentials are rejected for the `vizao` database. The isolated server enables the assistant with `AI_PROVIDER=simulated`, so the browser suite does not call OpenAI or need an API key. It then deletes diagrams and assistant conversations, messages, runs, and locks in `vizao-validation` and stops the temporary database. A development server already listening on port 3000 is left running. Its own writes to `vizao` do not fail the suite, because the suite never connects to that database. If that server stops during the run, the command fails. If port 3100 or 27018 is busy, stop that process and run the command again.

The ignored copy sets Turbopack's workspace root to itself. Leave that setting out of the repository: the app has one lockfile, and the extra root exists only so the copy does not inherit the parent project. Playwright remains a development dependency. Failure screenshots, traces, and the HTML report are written under `.local/playwright/` and are not committed.

## User input limits

Define limits for user input in [`lib/input-limits.ts`](../lib/input-limits.ts). The editor controls and the diagram schema share these values. Diagram saves and pasted diagram fragments each accept up to 1 MiB of UTF-8 JSON. The dashboard search and the layers panel search each accept up to 100 characters. The geometry inspector accepts clearance values from 0 to 1 billion canvas units. Fill and border opacity accept percentages from 0 to 100, and font size accepts 1 to 256 canvas units. Text elements store their content in the same label field as other shapes, up to the card title limit. An assistant message accepts up to 8,000 characters. A conversation title accepts up to 120 characters. One assistant request accepts about 1 MiB of JSON, at most 200 diagram operations, and at most 200,000 accumulated tokens. The server environment can reduce the tool, output token and timeout limits. Each diagram permits one active request.

## Diagram dashboard

`/app` lists the signed-in owner's diagrams. **New diagram** creates an empty diagram and opens it. Search matches the name. Sort by last modification or by name. Each card shows a static thumbnail, the name, and the last modification time. The card menu opens, renames, duplicates, or deletes that diagram. Delete asks for confirmation. The Vizao mark in the editor returns to this list. With `AUTH_DISABLED=true` in development, the list uses the local development identity. Production does not accept that bypass.

## Canvas navigation

- The cursor tool selects by default. Click it to pan the canvas, and click it again to return to selection. Hold Space and left-drag, or right-drag, to pan temporarily from either mode.
- Scroll vertically with a mouse wheel. Drag two fingers over the canvas to pan in either direction. Scrollable menus and panels handle their own scrolling.
- Pinch or hold Control or Command and scroll to zoom around the cursor. The zoom controls zoom around the center.
- Click to select, Shift-click to add or remove items, and drag on empty canvas in selection mode to select a region.
- Press Escape or click empty canvas to clear the selection.

## Card controls

- Double-click a card or press Enter when it is selected to edit its text directly on the card. Escape cancels and restores the previous label for shapes, technology icons, containers, and existing Text elements, without a history entry. Press Enter to confirm a single-line label. On a Text element, Enter inserts a line break; click away to confirm. Confirming an unchanged label does not record a command. On a new Text element, Escape keeps written content and discards a blank draft.
- Drag to move a card. Press Escape before releasing to restore the original positions of the card, its group, and the contents of a container, without a history entry or a save. Arrow keys move selected cards by 1 canvas unit, and Shift + arrow keys move them by 10.
- Drag anywhere along the blue outline to resize one axis or drag a corner to resize both. Hold Shift to preserve the proportions. On Text, double-click an edge or corner to fit its axes to the content. Drag the circular handle above a selected card to rotate.
- Drag from an external blue port to start a connection from a central anchor. The four side centers remain magnetic. While creating or reconnecting, continue along the border to place the endpoint at any other position on that side.

## Connection controls

- While creating or reconnecting a line, approach a card border to see the exact destination and the route that will be saved. Move toward a side center to snap to its magnetic anchor, then continue along the border to place the endpoint freely again. After creation, drag the origin control to move the source from its port to any point along a perimeter.
- To create an orthogonal branch, drag from an orthogonal segment of an existing line. A selected line keeps its route handles; start the branch on the line itself rather than on a handle. The route leaves that segment at a right angle. The preview adds a second turn as the destination moves past the midpoint in the segment's routing direction. Drop on a card border or on empty canvas.
- Click a line to show its endpoints and route controls. Drag either white endpoint along the same border or to another border. The opposite endpoint stays connected. Drop on a valid border position to commit one undoable edit. Drop elsewhere or press Escape to restore the original connection.
- Connect several lines to the same side center and they share that side evenly, without changing the saved port. The preview shows the final position. To fix a line at an exact point, drag its endpoint along the border away from the center.
- Drag a filled blue route control to move a waypoint, shift an orthogonal segment, or adjust a curve. On a straight line, dragging the midpoint creates a polyline.
- Use **Route** in the contextual toolbar to switch route types or edit waypoint coordinates. Press Escape to cancel a drag, or use Undo after releasing the handle.
- Change the stroke, dash pattern, or destination arrow in the toolbar. **Reverse connection** swaps the endpoints while keeping the current path.

## Contextual formatting

- Select a card to change its fill, border, and text formatting. **Card details** contains its title, dimensions, and rotation. Right-click a card to access its controls, including for an individual card in a group.
- Open **Layers** in the contextual toolbar or right-click a card to access **Bring to front**, **Bring forward**, **Send backward**, and **Send to back**. The actions apply to the selected cards and keep their relative order. One-step actions cross neighboring layers even when the cards are far apart.
- Color, font size, and stroke thickness update on the canvas as you edit. Enter a value within the field's limits to apply a numeric change.
- Open **More actions** in the contextual toolbar to delete that shape or connection. Press Shift + F10 to focus the toolbar. Press Escape to clear the selection. Press Delete or Backspace to delete the selection when focus is on the canvas. Fields, popovers, the shape library, the layers panel, and the contextual toolbar keep those keys.
- Use the contextual toolbar to edit a selected shape or connection. Double-click a connection to edit its label in place (Enter or blur saves, Escape cancels), or use the **Connection label** field of a selected connection; press Enter or move focus away to save it, and leave it empty to remove the label. The **Geometry** panel shows clearances, intersections, crossings, and overlaps. The Vizao mark returns to the diagram dashboard. Click the diagram title in the header to rename it in place. Press Enter or move focus away to save, or press Escape to cancel.
- Open **Shapes** to search the full catalog or pick one of eight basic shapes and up to four recently placed types. Use the arrow keys to move through the picker, Enter to select, and Escape to close. **More options** opens the categorized library and carries over the search. Click an element and then an empty canvas spot, or drag a library item directly onto the canvas. Selection alone does not update **Recently used**. The browser remembers successful placements independently of the diagram and Undo/Redo. Close the library with its X button.
- Choose **Text** and click an empty canvas location to place a text element. The editor focuses it immediately and sizes the box to the text as you type. The element has no fill or border. Press Enter while editing to insert a line break. Click away to keep the text, or press Escape to keep a new text that has content and restore an existing one. An empty text, or one made only of spaces and line breaks, is removed. Deleting an existing text can be undone with its connections. Drag an edge to resize that axis manually; the text wraps and the font size stays the same. Double-click a resize edge to fit that axis to the content, or a corner to fit both. The opposite edge stays in place. Double-click the text itself to edit it again. The contextual toolbar changes its font size, color, and horizontal and vertical alignment. Click **Text** again to place another, or click the cursor tool or press Escape to cancel placement.
- The header shows the save status. Toggle **Geometry** from the header on any screen, or close it with its X button. The browser remembers the last choice across diagrams and sessions. Before a choice is made, Geometry defaults to open on wide screens and closed on smaller screens. Zoom and fit controls stay at the lower left. Undo and Redo sit below the main tools.

## Selection and editing shortcuts

| Action | macOS | Windows |
| --- | --- | --- |
| Select all | Command + A | Ctrl + A |
| Toggle an item in the selection | Command + click | Ctrl + click |
| Copy, paste, or cut | Command + C / V / X | Ctrl + C / V / X |
| Duplicate | Command + D | Ctrl + D |
| Duplicate a card or selection by dragging | Option + drag | Alt + drag |
| Duplicate a selection of cards in a direction | Option + arrow | Alt + arrow |
| Group or ungroup | Command + G / Command + Shift + G | Ctrl + G / Ctrl + Shift + G |
| Undo or redo | Command + Z / Command + Shift + Z | Ctrl + Z / Ctrl + Shift + Z |

Groups select and move together. Copying cards includes connections between them and preserves their groups. Copying or duplicating a container includes its descendants. Cutting or deleting a container leaves those descendants in place. Children of a nested container join its parent. **Delete with contents** removes them too. Pasting places the cards in the center of the visible canvas. Undo and redo track diagram edits for the current editor session.

## Organization

- With two or more cards selected, open **Align and distribute** on the contextual toolbar. Alignment uses the selection bounds. Distribution needs three cards and equal gaps between edges; it stays disabled when the cards would have to overlap.
- Dragging a card snaps to nearby edges, centers, and equal gaps. Hold Option or Alt after the drag starts to ignore that snap. Option-drag from pointer down still duplicates.
- Architecture containers live in the **Containers** library category. Drop a card inside a highlighted container to parent it, or use **Remove from container** in the layers panel. Children keep their canvas position.
- **Lock** and **Hide** are on the contextual toolbar and on each layers row. A locked card can be selected and unlocked. A hidden card stays in the diagram and returns through the layers panel.
- The **Layers panel** button sits below Undo and Redo and does not resize the canvas. The list is front to back. Drag a row to reorder it among siblings, or drop it on a container to change its parent. Bring forward and Send backward are the keyboard alternatives.

## Assistant

**Assistant** in the header toggles a panel over the canvas. The browser remembers the user's open or closed choice across diagrams and sessions, independently of Geometry. The panel does not resize the canvas or cover Geometry on a wide screen. Enter sends a message. Shift+Enter inserts a line break. Delete and the other canvas shortcuts stay in the composer and do not change the diagram.

The panel shows the current conversation, older conversations, and confirmation before deletion. An active request pauses diagram editing. The canvas shows “AI is working...” and “Editing is temporarily disabled.” with a loading indicator over a dimmed canvas, and the chat shows a processing indicator, until the request succeeds, is rejected, is cancelled, times out, or fails. Selection, copy, pan, zoom and Geometry stay available. **Stop** cancels a pending edit. Closing and reopening the panel keeps the same run. Applied and saved states are shown per request. **Undo assistant changes** acts on that request when its batch is the latest undo entry.

For a focused, trace-enabled check of the assistant and the reported WebKit cases, run:

```bash
npm run test:e2e -- --project=webkit assistant.spec.ts hierarchy.spec.ts persistence.spec.ts scale.spec.ts --trace=on --repeat-each=2
```

### Manual Assistant homologation

Use a fresh validation database and independent empty diagrams for each model. Configure `AI_ENABLED=true`, `AI_PROVIDER=openai`, then first `OPENAI_MODEL=gpt-5.4-mini` and repeat with `gpt-5.4-nano`. Supply an authorized server-side key and stay within the agreed account budget. Keep the same revision, tools, limits and requests.

1. Create Angular, Spring Boot, PostgreSQL, MongoDB, Redis and RabbitMQ. Request five curved connections: Angular to Spring Boot, and Spring Boot to each of the four services. Check the registered MongoDB card with its green document storage icon and red Redis artwork.
2. Ask: “Adicione apenas uma segunda API Spring Boot abaixo da API existente. Conecte-a aos quatro serviços existentes: PostgreSQL, MongoDB, Redis e RabbitMQ. Não crie outros cards. Reorganize os elementos se necessário para minimizar cruzamentos.” Expect one additional card and four curves, with no duplicates.
3. Ask: “Crie uma VPC contendo todas as APIs, PostgreSQL, MongoDB, Redis e RabbitMQ. Mantenha Angular fora dela, dimensione o container automaticamente e preserve todas as conexões existentes.” Expect one container with six members, Angular outside and the nine existing connections retained. Check Geometry, including residual warnings and the absence of new blocking errors.
4. Organize the architecture while preserving topology, route styles and membership. In an independent diagram with the initial architecture, repeat the VPC request with one API and five connections. Also create an empty container.
5. Repeat a route-style no-op, replace a technology, cancel a pending edit, and save concurrent changes in a second tab before and after local application. Check the working notice, overlay, Stop, Undo/Redo, final feedback, reload and revision protection.

Record model, latency, token usage if available, tool calls, actual resulting counts, diagnostics and fidelity to the request. If a step fails, record it and use an independent fixture for subsequent stages. Compare cost per successful request. A new crossing or clearance warning can coexist with a successful edit. Check Geometry for details. A geometry rejection discards the working copy. Saving is confirmed separately after autosave. Definitive homologation requires the real-model run as well as the automated suite.

The deterministic fixtures in `tests/ai-assistant.test.ts`, `tests/diagram-organization.test.ts` and `tests/diagram-geometry.test.ts` exercise wrapping, fan-out, crossings, blocked intersections and shared stub classification with the simulated provider. The VPC regression also uses the persisted geometry of a seven-card architecture that previously failed wrapping, with position and anchor variations, route-index comparisons, and atomic Undo/Redo. Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run test:e2e`, `npm run build` and `npm run build -- --webpack` before release. Isolate production builds from the live development server.

Messages and the diagram context are sent to OpenAI when that provider is configured. The simulated provider used by tests does not make that claim. Reopening a diagram restores the saved conversation and does not apply old operations again. Switching diagrams cancels the request that was in progress. Search matches names and types.

### Local Assistant execution traces and offline replay

Tracing is disabled unless `NODE_ENV=development` and `AI_TRACE_DIAGRAM_ID` exactly matches the requested diagram ID. Use a duplicate of the diagram with representative, non-sensitive content. The duplicate has a new conversation history, so a model may generate a different plan; the trace captures the plan actually returned for that run.

1. Duplicate the diagram in the dashboard and open the duplicate. Copy its diagram ID from `/app/diagrams/<id>`.
2. Stop the existing development server normally and restart it from the repository root with `AI_TRACE_DIAGRAM_ID=<duplicate-id> npm run dev`. Keep the existing provider, model and tool limit. Open the app through `http://localhost:3000` and reload the page. If another application owns port 3000, choose a free port (for example `npm run dev -- --port 3101`) for both launches and use the matching localhost URL.
3. Run the request manually once in the duplicate. The server writes `.local/ai-traces/<run-id>.ndjson` with mode `0600`. The file includes the loaded runtime function hashes, source fingerprints, input and budgeted conversation context, provider turns, exact tool calls and outputs, states, diagnostics, route segments, recovery candidates and final server outcome. Geometry validation uses uncached routes. The trace also compares those with a separate warmed index and records actual production index decisions where the tools use an index.
4. Replay from the repository root, without the model or database:

   ```bash
   node --import tsx scripts/replay-ai-trace.ts .local/ai-traces/<run-id>.ndjson
   ```

   Replay runs the same message handler, in-memory store, tool loop, geometry recovery and final validation. Provider responses and IDs come from the trace. The recorded saved revision is supplied to the handler's revision check. If the handler offers operations, replay applies them to the copied document through the same client application function and verifies its stamp. The replay report is written alongside the trace. Compare `exactPipelineMatch`, `firstDifference`, `sourceDifferences`, `handlerStatus` and `clientApply`. Timing metrics are excluded from exact comparison. A trace cannot reproduce unrelated external changes in concurrency or cancellation timing, and a new model response is never requested.
5. Stop the trace-enabled server and restart normally (`npm run dev`) to disable tracing.

For controlled offline regression variants, pass `--delete-cards-only` to omit captured standalone connection deletion calls, or `--preserve-edges-from .local/ai-traces/<earlier-run>.ndjson` to restore compatible edges whose endpoints still exist in the later captured document. The reference trace must belong to the same diagram. Variant results intentionally diverge from the captured pipeline and never change the source document.

Trace files are private, ignored by Git and limited to 32 MiB per run. They contain diagram data and relevant conversation text needed for replay. Do not include credentials in diagram content or requests, and share only with authorized maintainers. The tracer excludes server credentials and redacts recognized credential strings. Redacted, truncated or incomplete traces cannot be replayed exactly. The trace performs extra geometry calculations, so timing measurements from trace-enabled runs are diagnostic only. No changes are made to the source diagram by the offline replay.

## README diagram

[vizao.json](images/vizao.json) is the saved diagram behind `docs/images/vizao.webp`. The editor has no import button. With the app running on port 3000, this command creates a new diagram from the file and prints its address:

```sh
node --input-type=module -e '
import { readFileSync } from "node:fs";
const api = "http://127.0.0.1:3000/api/diagrams";
const source = JSON.parse(readFileSync("docs/images/vizao.json", "utf8"));
const { diagram } = await (await fetch(api, { method: "POST" })).json();
const response = await fetch(`${api}/${diagram.id}`, {
  method: "PUT", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...source, id: diagram.id, revision: diagram.revision }),
});
if (!response.ok) throw new Error(await response.text());
console.log(`http://127.0.0.1:3000/app/diagrams/${diagram.id}`);
'
```

After changing the diagram, export the image with **Download PNG**, convert it to WebP, and save the response of `GET /api/diagrams/<id>` over `vizao.json`. Commit both files together.
