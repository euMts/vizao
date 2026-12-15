import { useEffect, useId, useRef } from "react";
import type { ShapeId } from "../domain/shapes";
import { IconButton } from "./property-controls";
import { quickShapes, ShapeButtons, ShapeLibrary } from "./shape-library";

const tools = [
  { id: "select", label: "Select", icon: "cursor" },
  { id: "pan", label: "Pan", icon: "hand", shortcut: { label: "Space to pan temporarily", keys: "Space" } },
  { id: "connect", label: "Connect", icon: "route" },
] as const;

export type CanvasTool = (typeof tools)[number]["id"];
export type ShapePanel = "quick" | "library";

const history = [
  { id: "undo", label: "Undo", icon: "undo", shortcut: { label: "Ctrl/⌘+Z", keys: "Control+Z Meta+Z" } },
  { id: "redo", label: "Redo", icon: "redo", shortcut: { label: "Ctrl/⌘+Shift+Z", keys: "Control+Shift+Z Meta+Shift+Z" } },
] as const;

export function CanvasToolbar({
  tool, onToolChange, panel, onPanelChange, onClosePanel, shape, onShapeChange, historyActions,
}: {
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  panel?: ShapePanel;
  onPanelChange: (panel?: ShapePanel) => void;
  onClosePanel: (restoreFocus?: boolean) => void;
  shape?: ShapeId;
  onShapeChange: (shape: ShapeId) => void;
  historyActions: Record<(typeof history)[number]["id"], { run: () => void; disabled: boolean }>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const quickId = `${panelId}-quick`;
  const libraryId = `${panelId}-library`;

  useEffect(() => {
    if (panel !== "quick") return;
    function dismissOutside(event: PointerEvent) {
      if (!(event.target instanceof Element) || root.current?.contains(event.target)) return;
      onClosePanel();
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [panel, onClosePanel]);

  function toolButton({ id, ...item }: (typeof tools)[number]) {
    return <IconButton key={id} {...item} pressed={!shape && tool === id} onClick={() => onToolChange(id)} />;
  }

  return (
    <div className="diagram-canvas-tools" ref={root}>
      <div className="diagram-tool-panel diagram-property-strip" role="group" aria-label="Canvas tools">
        {tools.slice(0, 2).map(toolButton)}
        <div className="diagram-tool-category">
          <IconButton label="Shapes" icon="shapes" pressed={Boolean(shape)} expanded={Boolean(panel)}
            controls={panel === "library" ? libraryId : quickId}
            onClick={() => {
              if (panel === "library") root.current?.querySelector<HTMLInputElement>(".diagram-shape-library input")?.focus();
              else onPanelChange(panel === "quick" ? undefined : "quick");
            }} />
          <div id={quickId} className="diagram-tool-popover diagram-property-popover" role="group"
            aria-label="Quick shapes" hidden={panel !== "quick"}>
            {panel === "quick" && <ShapeButtons items={quickShapes} selected={shape}
              onSelect={(id) => { onShapeChange(id); onClosePanel(true); }} />}
            <button type="button" className="diagram-shape-more" onClick={() => onPanelChange("library")}>More options</button>
          </div>
        </div>
        {toolButton(tools[2])}
      </div>
      <div className="diagram-tool-panel diagram-property-strip" role="group" aria-label="Edit history">
        {history.map(({ id, ...item }) => (
          <IconButton key={id} {...item} disabled={historyActions[id].disabled} onClick={historyActions[id].run} />
        ))}
      </div>
      <section id={libraryId} className="diagram-shape-library diagram-property-popover" role="dialog"
        aria-label="Shapes and elements" hidden={panel !== "library"}>
        {panel === "library" && <ShapeLibrary selected={shape} onSelect={onShapeChange} onClose={() => onClosePanel(true)} />}
      </section>
    </div>
  );
}
