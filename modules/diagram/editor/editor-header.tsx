import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useHydrated } from "@/lib/client-hydration";
import { inputLimits } from "../../../lib/input-limits";
import { editingPausedMessage, Icon } from "./property-controls";

export function EditorHeader({ name, onRename, onExportImage, status, assistantRunning, onLeave, inspectorId, inspectorOpen, inspectorToggle, onToggleInspector, assistantId, assistantOpen, onToggleAssistant }: {
  name: string;
  onRename: (name: string) => void;
  onExportImage: () => Promise<boolean>;
  status?: ReactNode;
  assistantRunning: boolean;
  onLeave: () => Promise<boolean>;
  inspectorId: string;
  inspectorOpen: boolean;
  inspectorToggle: RefObject<HTMLButtonElement | null>;
  onToggleInspector: () => void;
  assistantId: string;
  assistantOpen: boolean;
  onToggleAssistant: () => void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [editingName, setEditingName] = useState(false);
  const [exporting, setExporting] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const nameButton = useRef<HTMLButtonElement>(null);
  const restoreNameFocus = useRef(false);

  useLayoutEffect(() => {
    if (editingName) {
      nameInput.current?.focus();
      nameInput.current?.select();
    } else if (restoreNameFocus.current) {
      restoreNameFocus.current = false;
      nameButton.current?.focus();
    }
  }, [editingName]);

  if (assistantRunning && editingName) setEditingName(false);

  return (
    <header className="diagram-header">
      <div className="diagram-header-title">
        <Link href="/app" className="diagram-brand" aria-label="Back to diagrams" title="Back to diagrams"
          onNavigate={(event) => {
            event.preventDefault();
            void onLeave().then((ready) => { if (ready) router.push("/app"); });
          }}>
          <span className="diagram-brand-mark"><Icon name="brand" /></span>
          Vizao
        </Link>
        <h1 className="diagram-header-name">
          {editingName && !assistantRunning ? (
            <input ref={nameInput} aria-label="Diagram name" defaultValue={name} {...inputLimits.diagramName}
              onBlur={({ currentTarget }) => {
                const nextName = currentTarget.value.trim();
                setEditingName(false);
                if (nextName.length >= inputLimits.diagramName.minLength && nextName !== name) onRename(nextName);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
                event.preventDefault();
                restoreNameFocus.current = true;
                if (event.key === "Escape") event.currentTarget.value = name;
                event.currentTarget.blur();
              }} />
          ) : (
            <button ref={nameButton} type="button" title={assistantRunning ? editingPausedMessage : "Rename diagram"} disabled={!hydrated || assistantRunning} onClick={() => setEditingName(true)}>
              {name}
            </button>
          )}
        </h1>
      </div>
      <div className="diagram-header-actions">
        {status}
        <button type="button" className="diagram-inspector-toggle" aria-label="Download PNG" title="Download PNG"
          aria-busy={exporting || undefined} disabled={!hydrated || exporting}
          onClick={() => {
            setExporting(true);
            void onExportImage().finally(() => setExporting(false));
          }}>
          <Icon name="download" />
        </button>
        <button type="button" className="diagram-ai-toggle" aria-label="Assistant" title="Assistant"
          aria-expanded={assistantOpen} aria-controls={assistantId} disabled={!hydrated} onClick={onToggleAssistant}>
          <Icon name="assistant" />
          <span className="diagram-ai-toggle-label">Assistant</span>
        </button>
        <button type="button" className="diagram-inspector-toggle" ref={inspectorToggle} aria-label="Geometry" title={inspectorOpen ? "Close Geometry" : "Open Geometry"}
          aria-expanded={inspectorOpen} aria-controls={inspectorId} disabled={!hydrated} onClick={onToggleInspector}>
          <Icon name="panel" />
        </button>
      </div>
    </header>
  );
}
