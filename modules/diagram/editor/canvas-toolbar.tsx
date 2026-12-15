import { useEffect, useId, useRef } from "react";
import type { ShapeId } from "../domain/shapes";
import { IconButton } from "./property-controls";
import { quickShapes, ShapeButtons, ShapeLibrary } from "./shape-library";

const canvasTools = [
  { id: "select", label: "Select", icon: "cursor" },
  { id: "pan", label: "Pan", icon: "hand", shortcut: { label: "Space to pan temporarily", keys: "Space" } },
  { id: "shapes", label: "Shapes", icon: "shapes" },
  { id: "text", label: "Text", icon: "text" },
] as const;

export type CanvasTool = Exclude<(typeof canvasTools)[number]["id"], "shapes">;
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
  const cursor = canvasTools.find((item) => item.id === (tool === "pan" ? "pan" : "select")) ?? canvasTools[0];

  useEffect(() => {
    if (panel !== "quick") return;
    function dismissOutside(event: PointerEvent) {
      if (!(event.target instanceof Element) || root.current?.contains(event.target)) return;
      onClosePanel();
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [panel, onClosePanel]);

  function activateCursor() {
    const placing = Boolean(shape) || tool === "text";
    onToolChange(placing || tool !== "select" ? "select" : "pan");
  }

  return (
    <div className="diagram-canvas-tools" ref={root}>
      <div className="diagram-tool-panel diagram-property-strip" role="group" aria-label="Canvas tools">
        {canvasTools.map((item) => {
          if (item.id === "pan") return null;
          if (item.id === "select") {
            return <IconButton key="cursor" label={cursor.label} icon={cursor.icon}
              shortcut={"shortcut" in cursor ? cursor.shortcut : undefined}
              pressed={!shape && tool !== "text"} onClick={activateCursor} />;
          }
          if (item.id === "shapes") {
            return (
              <div className="diagram-tool-category" key={item.id}>
                <IconButton label={item.label} icon={item.icon} pressed={Boolean(shape)} expanded={Boolean(panel)}
                  controls={panel === "library" ? libraryId : quickId}
                  onClick={() => {
                    if (panel === "library") {
                      root.current?.querySelector<HTMLInputElement>(".diagram-shape-library input")?.focus();
                      return;
                    }
                    if (tool === "text") onToolChange("select");
                    onPanelChange(panel === "quick" ? undefined : "quick");
                  }} />
                <div id={quickId} className="diagram-tool-popover diagram-property-popover" role="group"
                  aria-label="Quick shapes" hidden={panel !== "quick"}>
                  {panel === "quick" && <ShapeButtons items={quickShapes} selected={shape}
                    onSelect={(id) => { onShapeChange(id); onClosePanel(true); }} />}
                  <button type="button" className="diagram-shape-more" onClick={() => onPanelChange("library")}>More options</button>
                </div>
              </div>
            );
          }
          return <IconButton key={item.id} label={item.label} icon={item.icon} pressed={tool === item.id}
            onClick={() => onToolChange(tool === item.id ? "select" : item.id)} />;
        })}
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
