import { useEffect, useId, useRef, useState } from "react";
import type { ShapeId } from "../domain/shapes";
import { editingPausedMessage, IconButton } from "./property-controls";
import { ShapeLibrary } from "./shape-library";
import { QuickShapes } from "./quick-shapes";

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
  tool, onToolChange, panel, onPanelChange, onClosePanel, shape, onShapeChange, getRecentShapes, historyActions,
  layersOpen, onToggleLayers, readOnly,
}: {
  readOnly: boolean;
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  panel?: ShapePanel;
  onPanelChange: (panel?: ShapePanel) => void;
  onClosePanel: (restoreFocus?: boolean) => void;
  shape?: ShapeId;
  onShapeChange: (shape: ShapeId) => void;
  getRecentShapes: () => readonly ShapeId[];
  historyActions: Record<(typeof history)[number]["id"], { run: () => void; disabled: boolean }>;
  layersOpen: boolean;
  onToggleLayers: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [librarySearch, setLibrarySearch] = useState("");
  const panelId = useId();
  const quickId = `${panelId}-quick`;
  const libraryId = `${panelId}-library`;
  const cursor = canvasTools.find((item) => item.id === (tool === "pan" ? "pan" : "select")) ?? canvasTools[0];

  useEffect(() => {
    if (panel !== "quick") return;
    function dismissOutside(event: PointerEvent) {
      if (!(event.target instanceof Element)) return;
      const trigger = event.target.closest(".diagram-tool-category");
      if (trigger && root.current?.contains(trigger)) return;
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
                <IconButton label={item.label} icon={item.icon} disabled={readOnly} disabledReason={readOnly ? editingPausedMessage : undefined} pressed={Boolean(shape)} expanded={Boolean(panel)}
                  controls={panel === "library" ? libraryId : panel === "quick" ? quickId : undefined}
                  onClick={() => {
                    if (panel === "library") {
                      root.current?.querySelector<HTMLInputElement>(".diagram-shape-library input")?.focus();
                      return;
                    }
                    if (tool === "text") onToolChange("select");
                    onPanelChange(panel === "quick" ? undefined : "quick");
                  }} />
                {panel === "quick" && <QuickShapes id={quickId} selected={shape} getRecentShapes={getRecentShapes}
                  onSelect={(id) => { onShapeChange(id); onClosePanel(true); }}
                  onMore={(query) => { setLibrarySearch(query); onPanelChange("library"); }}
                  onDismiss={() => onClosePanel(true)} />}
              </div>
            );
          }
          return <IconButton key={item.id} label={item.label} icon={item.icon} disabled={readOnly} disabledReason={readOnly ? editingPausedMessage : undefined} pressed={tool === item.id}
            onClick={() => onToolChange(tool === item.id ? "select" : item.id)} />;
        })}
      </div>
      <div className="diagram-tool-panel diagram-property-strip" role="group" aria-label="Edit history">
        {history.map(({ id, ...item }) => (
          <IconButton key={id} {...item} disabled={historyActions[id].disabled} disabledReason={readOnly ? editingPausedMessage : undefined} onClick={historyActions[id].run} />
        ))}
      </div>
      <div className="diagram-tool-panel diagram-property-strip" role="group" aria-label="Layers">
        <IconButton label="Layers panel" icon="layers" pressed={layersOpen} onClick={onToggleLayers} />
      </div>
      <section id={libraryId} className="diagram-shape-library diagram-property-popover" role="dialog"
        aria-label="Shapes and elements" hidden={panel !== "library"}>
        {panel === "library" && <ShapeLibrary selected={shape} initialSearch={librarySearch}
          onSelect={onShapeChange} onClose={() => onClosePanel(true)} />}
      </section>
    </div>
  );
}
