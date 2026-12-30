<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->

## Vizao

Vizao is an early-stage visual diagramming project intended for independent hosting. The current app uses the Next.js App Router, TypeScript, React, Tailwind CSS, and ESLint. See [architecture](docs/architecture.md) and [development](docs/development.md) for the current structure and checks.

- Follow the naming, styling, and component conventions in the nearest code. Reuse existing components and behavior before adding new ones. Use Server Components by default and add client boundaries where browser APIs or interactivity require them.
- Follow the [design system](docs/design-system.md) for all interface work, including agent-generated changes. Consume semantic tokens from [app/globals.css](app/globals.css). Reuse shared components, variants, and sizes, and centralize new color values, tonal variations, and interaction states in the theme. Keep the interface light across system color preferences, with accessible contrast, keyboard focus, and recognizable interaction states. Keep diagram paint independent from theme tokens.
- Register canvas tools in [canvas-toolbar.tsx](modules/diagram/editor/canvas-toolbar.tsx). Keep the cursor tool first: it toggles selection and canvas panning, with the cursor and hand icons, icon-only buttons, and shortcut tooltips. Keep Shapes, then Text. Keep Undo and Redo in the separate history group. Reuse shared controls and tokens. Keep creation and editing rules in their existing commands and interaction handlers. Share search and shape previews between the compact picker and the library. Keep recently placed shape IDs in browser preferences outside diagram state and history.
- Register shapes in a declarative pack through [shapes.ts](modules/diagram/domain/shapes.ts). Follow the [Shape Packs guide](docs/shape-packs.md) for stable IDs, geometry, supported controls, search metadata, and local asset provenance and licenses. Adding a technology must reuse existing renderers, interactions, and diagram contracts. Use the declared outline for rendering, perimeter anchors, diagnostics, and routing. Keep the existing text sizing and blank-text behavior and preserve saved perimeter semantics.
- Whenever you add or change a user input, define or reuse its limits in [lib/input-limits.ts](lib/input-limits.ts). Import the limits in the UI controls and in the validation that accepts the input, including API and clipboard boundaries where applicable.
- As the editor evolves, keep diagram data, editing state, and rendering separate. Preserve any established diagram schema, coordinate system, element dimensions, and connection semantics. Make intentional schema changes explicit and account for saved diagrams.
- Keep visual card order in the domain's back-to-front `nodeOrder`. Route layer edits through the shared command and keep selection controls and connection geometry independent of the persisted order.
- Keep organization edits in the diagram domain. Alignment and distribution move each eligible group or container subtree once. Container membership is an explicit parent id. Lock, visibility, and layer order are saved with the diagram. Alignment guides stay transient overlays.
- Keep connections from sharing a line. Connections attached to a port divide that side of the card evenly, ordered by the position of the card at the other end, and intermediate runs of automatic orthogonal routes open parallel lanes. Derive both in [connection-slots.ts](modules/diagram/geometry/connection-slots.ts) and [route-lanes.ts](modules/diagram/geometry/route-lanes.ts) wherever a route is resolved, without writing them to the diagram. Endpoints placed on the perimeter by the user keep their saved offset.
- Share geometry severity between the inspector and Assistant. Structural integrity is mandatory. New or aggravated geometric errors block application after bounded recovery. Residual crossings and clearance warnings remain visible and are reported from the domain. Compare severity, affected IDs and magnitude against the baseline. Keep the 21 canvas-unit shared stub limit restricted to a legitimate common terminal.
- Wrap existing cards with the domain's `wrapNodes` command. Preserve selected subtrees, IDs, connections and absolute positions whenever feasible. Fit rotated bounds with shared padding and title geometry, keep external cards fixed and respect locks and fixed positions.
- Keep credentials server-side. Exclude secrets and sensitive information from source, client bundles, logs, errors, screenshots, and reports. Treat `.local/` as private workspace data and follow the [security policy](SECURITY.md). The diagram assistant reads `OPENAI_API_KEY` and `OPENAI_MODEL` only on the server. Assistant edits go through the existing diagram commands, one undo step per applied request, and conversations stay outside the diagram document. The domain places new cards that were given no coordinates, tries other card sides for connections created in that request that still conflict, and reports an unchanged diagram from its own result.

- Implement the requested change and leave hands-on validation to the project owner. Run automated tests, lint, type checks, production builds, or browser checks only when explicitly requested. Keep documentation aligned with the implemented behavior.
- Create commits, push, or create branches only when explicitly requested.
