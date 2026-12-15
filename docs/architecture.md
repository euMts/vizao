# Architecture

The Next.js App Router redirects `/` to `/app`. The editor page resolves access and loads data at request time. `GET` and `PUT /api/diagrams/[id]` resolve access again, then scope every query to the authenticated owner.

- `modules/auth/server` resolves request identity. A stable local identity is available only when both the environment is development and `AUTH_DISABLED` is exactly `true`. Future authentication can replace the resolver.
- `modules/diagram/domain` owns the Zod-validated JSON contract and typed edit commands. Commands preserve node and port references, including removing attached edges when a node is deleted.
- `modules/diagram/geometry` computes anchors, line segments, path lengths, and diagnostics from the domain model. It runs independently of the browser.
- `modules/diagram/editor` adapts the domain to React Flow, keeps interactivity in a per-editor Zustand store, and emits committed snapshots through a callback. Selection and drag previews stay in memory. `app/app/persisted-editor.tsx` owns the HTTP autosave queue.
- `modules/diagram/server` uses Mongoose and stores one canonical document per diagram in `diagrams`. A unique owner and initial-slot index makes initialization idempotent. Writes match the owner and expected revision atomically. `schemaVersion` describes the contract, while `revision` tracks saved edits.

## Geometry

Coordinates are in logical canvas units, equivalent to pixels at zoom 1. X grows right and Y grows down. Rectangles store their unrotated top-left position and positive explicit dimensions. An optional clockwise angle in degrees rotates each rectangle around its center. Existing cards without an angle use zero. Port offsets run from 0 to 1 along the local sides, and the port anchors rotate with the rectangle. Coordinates are bounded to ±1 billion and dimensions to 1 billion units.

In schema version 2, each edge endpoint is either attached to a card port or free at a canvas coordinate. Version 1 endpoints are normalized when a diagram is read and written in the new format on its next save. Reconnecting edits one endpoint of an existing edge and keeps the edge ID, style, and data. The preview and command both resolve the new approach and keep only the manual waypoints the repaired path still visits in order.

Routes can be straight, orthogonal, polyline, or quadratic Bézier. Manual orthogonal and polyline routes store canvas waypoints. Manual curves store one quadratic control point. Rendering and diagnostics share the same resolved segments, including the sampled curve. The viewport, selection, and visual styles have no effect on geometric analysis.

The editor shows virtual route handles without inserting waypoints. It previews endpoint and route drags locally and commits one typed domain command per completed gesture. Free endpoint nodes used by the React Flow adapter stay outside the saved diagram.

Cards can share an optional group ID. Each card belongs to at most one group, and a group needs at least two cards. Group membership does not change canvas coordinates or port references. Undo and redo keep recent diagram snapshots in the editor session and preserve the current viewport.

Shape capabilities declare the minimum dimensions and available controls. The shared resize calculator and anchor resolver operate on domain geometry. The editor's interaction overlays use screen units and divide by zoom to place controls in the canvas. Visual port offsets, drag previews, and gestures stay in the editor. Committing a resize or connection records one domain command in undo history.

Segment intersections distinguish crossings, touches, and overlaps. The router uses the shared collision checks to keep connections outside their attached cards with a clearance of 12 canvas units along the detour. It uses the shortest safe detour available between route points and removes loops and retraced segments from line and orthogonal paths. Orthogonal detours retain horizontal and vertical segments. If an endpoint has no safe approach, the editor declines the new attachment. Existing connections use their configured route when no safe detour is available. Diagnostics check the rendered route against all cards.

The contextual toolbar projects card bounds and the midpoint by rendered path length into the viewport. Its screen-space controls stay outside the diagram geometry. Optional node paint and text styles and edge line styles use the same validated contract for editor commands, saves, and clipboard fragments. Older diagrams use the original appearance as defaults.

Reversing a connection swaps its endpoint references and the order of its stored waypoints. The optional `routingReversed` field preserves the original traversal order for elbow and detour resolution. The resolver returns segments in the connection's new direction, so arrowheads and editing handles follow the updated endpoints.
