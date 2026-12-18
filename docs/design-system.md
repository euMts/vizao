# Vizao design system

[app/globals.css](../app/globals.css) owns the palette and semantic tokens. The official colors are Primary `#1D5C96`, Accent `#7DB0DE`, and Primary Dark `#12395D`. Vizao uses a light theme regardless of the system color preference. Tailwind utilities and component CSS resolve to the same tokens.

| Role | Tokens |
| --- | --- |
| Primary action | `--primary`, `--primary-foreground`, `--primary-border`, `--primary-hover`, `--primary-active` |
| Accent and emphasis | `--accent`, `--accent-foreground`, `--interactive-foreground`, `--focus-ring` |
| Surfaces and text | `--background`, `--surface`, `--surface-muted`, `--foreground`, `--muted-foreground` |
| Boundaries | `--border` for layout, `--control-border` for input boundaries |
| Interactive states | `--hover`, `--active`, `--selected`, `--selected-foreground`, `--selected-hover`, `--selected-active`, `--disabled`, `--disabled-foreground` |
| Status | `--success`, `--error`, `--warning` and their corresponding surface tokens |
| Canvas | `--canvas-background`, `--canvas-grid`, `--canvas-control`, `--canvas-selection`, `--canvas-preview`, `--canvas-editing-scrim` and corresponding interaction tokens |

Use neutral surfaces for structure and the accent for interactive emphasis. Reuse the editor's button variants, fields, menus, and property controls. Extend their shared variants, sizes, or states when needed. Add color values and derived shades only in the theme, then consume them through semantic roles. Use native tooltips for controls that already expose help through a title.

## Canvas toolbars

The left toolbar stays outside the transformed canvas. Register tools in [canvas-toolbar.tsx](../modules/diagram/editor/canvas-toolbar.tsx), in order: cursor, shapes, and text. The cursor tool starts in selection mode with the cursor icon. Clicking it switches to canvas panning and the hand icon; clicking it again returns to selection. Its name, tooltip, pressed state, and canvas cursor follow the active mode. Space still pans temporarily. Define shapes in [Shape Packs](shape-packs.md). Set a quick-order value only for a shape that belongs in the compact picker. The library displays labeled previews in expandable categories and searches definition metadata. The compact picker uses icon-only buttons for basic shapes and labeled previews for search results and recently placed elements. The text element is registered in the same shape registry, outside those categories, and is placed with the Text tool. It uses the same padded connection handles and perimeter snapping as shapes. It has no fill or border. Each axis is auto or manual. Auto axes match the measured text, and a double-click on a resize edge or corner fits the corresponding axes without opening the editor. Use icon buttons with accessible names and native tooltips, adding keyboard shortcuts only when implemented. The shape picker shares catalog search and previews with the library. Its footer opens the library with the current search. Choosing a shape or text arms one placement. After insertion, focus moves to the element's text field. The library stays open during canvas interactions. Close it with the X button. Keep Undo and Redo in a separate panel immediately below the tools and derive their disabled states from editor history.

Use the shared icon button, floating surface styles, and selection and focus tokens for both the main and contextual toolbars. Keep the fixed tool and popover bounds available to contextual placement. Toolbars operate independently of canvas gestures and the Geometry inspector.

Geometry has a header toggle and an internal close button at every screen size. Closing it expands the canvas and places the Assistant against the available right edge. Geometry and Assistant each remember their own open or closed preference across diagrams in browser storage.

Display technology artwork in its original colors and proportions. Place its editable label below the icon inside the shared selection box. Keep diagram paint in the diagram model. Node fills, borders, text colors, and edge strokes use stored styles and diagram defaults. Canvas chrome, focus, handles, selection, and temporary route previews use theme tokens.

Container titles occupy the full width of their header, respect the saved horizontal text alignment, and remain vertically centered when displayed.

Verify that the light theme remains consistent with either system color preference. Check AA text contrast, visible keyboard focus, and recognizable selected and disabled states. Pair status colors with readable labels.

## Assistant messages

Assistant explanations use safe CommonMark and GFM rendering, with compact headings, indented nested lists, code and horizontally scrollable tables. Raw HTML and remote images are omitted, and links use the renderer's safe URL policy. The original conversation text stays intact. Application summaries use semantic status tokens from the run outcome. A saved result is positive, saved warnings use attention, rejected/conflicted/failed persistence uses error, and completed no-ops, cancellation and pending application use neutral surfaces. The text identifies the actual state, and Undo is available only for applied edits that remain undoable.

The Assistant header uses the shared icon buttons with native tooltips. The history icon opens a labeled list of conversations for the current diagram. Each conversation has a delete action. The dashboard and Assistant use the shared `DeleteDialog` component for destructive confirmations, centered in the viewport with a red Delete button and a neutral Cancel button.

## Action shortcuts

Declare single-letter action shortcuts with `aria-keyshortcuts` and display the same letter using `ShortcutHint` from [action-shortcut.tsx](../app/components/action-shortcut.tsx). Call `handleActionShortcut` from the keyboard handler of the focused, open dialog or menu. It activates the corresponding enabled control through its existing click behavior. Text fields, modifier combinations and repeated key presses are ignored. Use unique letters within each scope. The shared delete dialog uses C for Cancel and D for Delete. The diagram menu uses O for Open, R for Rename and D for Delete (which opens the confirmation dialog).
