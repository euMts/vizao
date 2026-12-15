import { useEffect, useId, useRef } from "react";
import { IconButton, type IconName } from "./property-controls";

type ToolButton = {
  label: string;
  icon: IconName;
  shortcut?: { label: string; keys: string };
};

type Action = "addRectangle" | "deleteSelection";
type Entry =
  | (ToolButton & { kind: "tool"; id: string })
  | (ToolButton & { kind: "action"; action: Action })
  | (ToolButton & { kind: "category"; id: string; items: readonly (ToolButton & { action: Action })[] });

const entries = [
  { kind: "tool", id: "select", label: "Select", icon: "cursor" },
  { kind: "tool", id: "pan", label: "Pan", icon: "hand", shortcut: { label: "Space to pan temporarily", keys: "Space" } },
  {
    kind: "category", id: "shapes", label: "Shapes", icon: "shapes",
    items: [{ action: "addRectangle", label: "Rectangle", icon: "rectangle" }],
  },
  { kind: "tool", id: "connect", label: "Connect", icon: "route" },
  { kind: "action", action: "deleteSelection", label: "Delete selection", icon: "trash",
    shortcut: { label: "Delete / Backspace", keys: "Delete Backspace" } },
] as const satisfies readonly Entry[];

export type CanvasTool = Extract<(typeof entries)[number], { kind: "tool" }>["id"];
export type CanvasToolCategory = Extract<(typeof entries)[number], { kind: "category" }>["id"];

const history = [
  { id: "undo", label: "Undo", icon: "undo", shortcut: { label: "Ctrl/⌘+Z", keys: "Control+Z Meta+Z" } },
  { id: "redo", label: "Redo", icon: "redo", shortcut: { label: "Ctrl/⌘+Shift+Z", keys: "Control+Shift+Z Meta+Shift+Z" } },
] as const;

export function CanvasToolbar({ tool, onToolChange, category, onCategoryChange, actions, historyActions }: {
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  category?: CanvasToolCategory;
  onCategoryChange: (category?: CanvasToolCategory) => void;
  actions: Record<Action, { run: () => void; disabled?: boolean }>;
  historyActions: Record<(typeof history)[number]["id"], { run: () => void; disabled: boolean }>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!category) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onCategoryChange(undefined);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [category, onCategoryChange]);

  function closeCategory() {
    root.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus({ preventScroll: true });
    onCategoryChange(undefined);
  }

  return (
    <div className="diagram-canvas-tools" ref={root}
      onBlur={(event) => {
        if (category && !event.currentTarget.contains(event.relatedTarget)) onCategoryChange(undefined);
      }}>
      <div className="diagram-tool-panel diagram-property-strip" role="group" aria-label="Canvas tools">
        {entries.map((entry) => {
          if (entry.kind === "tool") {
            return <IconButton key={entry.id} {...entry} pressed={tool === entry.id}
              onClick={() => { onCategoryChange(undefined); onToolChange(entry.id); }} />;
          }
          if (entry.kind === "action") {
            const action = actions[entry.action];
            return <IconButton key={entry.action} {...entry} disabled={action.disabled}
              onClick={() => { onCategoryChange(undefined); action.run(); }} />;
          }
          const open = category === entry.id;
          const id = `${panelId}-${entry.id}`;
          return (
            <div className="diagram-tool-category" key={entry.id}>
              <IconButton {...entry} expanded={open} controls={id}
                onClick={() => onCategoryChange(open ? undefined : entry.id)} />
              <div id={id} className="diagram-tool-popover diagram-property-popover" role="group"
                aria-label={entry.label} hidden={!open}>
                {entry.items.map((item) => (
                  <IconButton key={item.action} {...item} showLabel disabled={actions[item.action].disabled}
                    onClick={() => { closeCategory(); actions[item.action].run(); }} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="diagram-tool-panel diagram-property-strip" role="group" aria-label="Edit history">
        {history.map(({ id, ...item }) => (
          <IconButton key={id} {...item} disabled={historyActions[id].disabled}
            onClick={() => { onCategoryChange(undefined); historyActions[id].run(); }} />
        ))}
      </div>
    </div>
  );
}
