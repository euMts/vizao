import Link from "next/link";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { inputLimits } from "../../../lib/input-limits";
import { Icon } from "./property-controls";

export function EditorHeader({ name, onRename, status, inspectorId, inspectorOpen, inspectorToggle, onToggleInspector, assistantId, assistantOpen, onToggleAssistant }: {
  name: string;
  onRename: (name: string) => void;
  status?: ReactNode;
  inspectorId: string;
  inspectorOpen: boolean;
  inspectorToggle: RefObject<HTMLButtonElement | null>;
  onToggleInspector: () => void;
  assistantId: string;
  assistantOpen: boolean;
  onToggleAssistant: () => void;
}) {
  const [editingName, setEditingName] = useState(false);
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

  return (
    <header className="diagram-header">
      <div className="diagram-header-title">
        <Link href="/app" className="diagram-brand" aria-label="Back to diagrams" title="Back to diagrams">
          <span className="diagram-brand-mark"><Icon name="brand" /></span>
          Vizao
        </Link>
        <h1 className="diagram-header-name">
          {editingName ? (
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
            <button ref={nameButton} type="button" title="Rename diagram" onClick={() => setEditingName(true)}>
              {name}
            </button>
          )}
        </h1>
      </div>
      <div className="diagram-header-actions">
        {status}
        <button type="button" className="diagram-ai-toggle" aria-label="Assistant" title="Assistant"
          aria-expanded={assistantOpen} aria-controls={assistantId} onClick={onToggleAssistant}>
          <Icon name="assistant" />
          <span className="diagram-ai-toggle-label">Assistant</span>
        </button>
        <button className="diagram-inspector-toggle" ref={inspectorToggle} aria-label="Geometry" title="Geometry"
          aria-expanded={inspectorOpen} aria-controls={inspectorId} onClick={onToggleInspector}>
          <Icon name="panel" />
        </button>
      </div>
    </header>
  );
}
