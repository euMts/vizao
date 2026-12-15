# Local development

Use Node.js 22.13 or later in the Node.js 22 release line and npm. Start MongoDB with Docker Compose or set a MongoDB URI from an existing installation.

```bash
npm ci
cp .env.example .env.local
docker compose up -d db
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). `MONGODB_URI` and `AUTH_DISABLED` are server-only. Keep local settings in the ignored `.env.local`.

The example `MONGODB_URI` uses the `vizao` database for new setups. Keep the URI that points to your existing database to continue working with saved diagrams.

| Command | Purpose |
| --- | --- |
| `npm ci` | Install dependencies from the lockfile |
| `npm run dev` | Run the development server with hot reload |
| `npm run typecheck` | Generate App Router types and check TypeScript |
| `npm run lint` | Check the project with ESLint |
| `npm test` | Run domain, geometry, and access policy unit tests |
| `npm run build` | Build the app without connecting to MongoDB |
| `npm start` | Serve the production build, with editor access denied until real authentication is added |

See the [architecture notes](architecture.md) for the domain and editor conventions.

Keep automated tests under `tests/` at the repository root.

## User input limits

Define limits for user input in [`lib/input-limits.ts`](../lib/input-limits.ts). The editor controls and the diagram schema share these values. Diagram saves and pasted diagram fragments each accept up to 1 MiB of UTF-8 JSON. The geometry inspector accepts clearance values from 0 to 1 billion canvas units.

## Canvas navigation

- Hold Space and left-drag, right-drag, or use the Pan tool to move the canvas.
- Scroll vertically with a mouse wheel. Drag two fingers over the canvas to pan in either direction. Scrollable menus and panels handle their own scrolling.
- Pinch or hold Control or Command and scroll to zoom around the cursor. The zoom controls zoom around the center.
- Click to select, Shift-click to add or remove items, and drag on empty canvas with the Select tool to select a region.
- Press Escape or click empty canvas to clear the selection.

## Card controls

- Double-click a card or press Enter when it is selected to edit its text. Press Escape to finish editing and save the text.
- Drag to move a card. Arrow keys move selected cards by 1 canvas unit, and Shift + arrow keys move them by 10.
- Drag anywhere along the blue outline to resize one axis or drag a corner to resize both. Hold Shift to preserve the proportions. Drag the circular handle above a selected card to rotate.
- Drag from an external blue port to start a connection. Approach a compatible card to snap to its nearest valid anchor. A subtle ring marks the destination, and the preview shows the route and arrow that will be saved. Press Escape to cancel.

## Connection controls

- Click a line to show its endpoints and route controls. Drag a white endpoint near a compatible card to snap to an anchor, or drop it on empty canvas to leave it free.
- Drag a filled blue route control to move a waypoint, shift an orthogonal segment, or adjust a curve. On a straight line, dragging the midpoint creates a polyline.
- Use **Route** in the properties panel to switch between straight, orthogonal, and curved paths. Press Escape to cancel a drag, or use Undo after releasing the handle.
- Right-click a card, or press Shift + F10 on a selected card, to open its properties. Press Delete or Backspace to delete selected elements.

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

Groups select and move together. Copying cards includes connections between them and preserves their groups. Pasting places the cards in the center of the visible canvas. Undo and redo track diagram edits for the current editor session.
