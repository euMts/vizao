import type { ReactNode, RefObject } from "react";
import { inputLimits } from "../../../lib/input-limits";
import { Icon } from "./property-controls";

export function EditorHeader({ name, onRename, status, onAddRectangle, inspectorId, inspectorOpen, inspectorToggle, onToggleInspector }: {
  name: string;
  onRename: (name: string) => void;
  status?: ReactNode;
  onAddRectangle: () => void;
  inspectorId: string;
  inspectorOpen: boolean;
  inspectorToggle: RefObject<HTMLButtonElement | null>;
  onToggleInspector: () => void;
}) {
  return (
    <header className="diagram-header">
      <div className="diagram-header-title">
        <span className="diagram-brand">
          <span className="diagram-brand-mark"><Icon name="brand" /></span>
          Vizao
        </span>
        <h1 className="sr-only">{name}</h1>
        <input
          className="diagram-header-name"
          aria-label="Diagram name"
          title={name}
          key={name}
          defaultValue={name}
          {...inputLimits.diagramName}
          onBlur={({ currentTarget }) => {
            const nextName = currentTarget.value.trim();
            if (nextName.length < inputLimits.diagramName.minLength || nextName === name) currentTarget.value = name;
            else onRename(nextName);
          }}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        />
      </div>
      <div className="diagram-header-actions">
        {status}
        <button className="diagram-inspector-toggle" ref={inspectorToggle} aria-label="Geometry" title="Geometry"
          aria-expanded={inspectorOpen} aria-controls={inspectorId} onClick={onToggleInspector}>
          <Icon name="panel" />
        </button>
        <button className="diagram-primary diagram-add" aria-label="Add rectangle" onClick={onAddRectangle}>
          <Icon name="plus" /><span className="diagram-add-verb">Add </span>Rectangle
        </button>
      </div>
    </header>
  );
}
