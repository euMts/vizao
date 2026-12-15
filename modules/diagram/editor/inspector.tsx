import { useId, useMemo, useState, type ReactNode } from "react";
import { inputLimits } from "../../../lib/input-limits";
import type { Diagram } from "../domain/schema";
import { analyzeDiagram, type Diagnostic } from "../geometry/analysis";
import { NumberField } from "./number-field";
import type { EditorStore } from "./store";

const diagnosticLabels: Record<Diagnostic["kind"], string> = {
  "node-overlap": "Overlapping rectangles",
  "node-clearance": "Rectangles too close",
  "edge-crossing": "Crossing connections",
  "edge-touch": "Touching connections",
  "edge-overlap": "Overlapping segments",
  "edge-node-intersection": "Connection passes through a rectangle",
  "edge-node-clearance": "Connection touches a rectangle or its clearance",
};

export function Inspector({ diagram, selection, store, status }: {
  diagram: Diagram;
  selection: ReadonlySet<string>;
  store: EditorStore;
  status?: ReactNode;
}) {
  const [clearance, setClearance] = useState(0);
  const diagnostics = useMemo(() => analyzeDiagram(diagram, { clearance }), [diagram, clearance]);
  const heading = useId();
  const { dispatch, select } = store.getState();

  function elementName(id: string) {
    return diagram.nodes.find((node) => node.id === id)?.data.label ||
      (diagram.nodes.some((node) => node.id === id) ? "Rectangle" : "Connection");
  }

  return (
    <aside className="diagram-inspector" aria-label="Diagram inspector">
      <header className="diagram-geometry-header">
        <h2>Geometry <span>{diagnostics.length}</span></h2>
      </header>
      <div className="diagram-inspector-content">
        <section aria-labelledby={heading}>
          <h2 id={heading}>Geometry checks</h2>
          <NumberField label="Clearance (canvas units)" value={clearance} {...inputLimits.geometryClearance} onChange={setClearance} />
          {diagnostics.length === 0 ? <p className="diagram-muted">No geometry issues found.</p> : (
            <ul className="diagram-diagnostics">
              {diagnostics.map((item, index) => {
                const ids = "nodeIds" in item ? item.nodeIds : "edgeIds" in item ? item.edgeIds : [item.edgeId, item.nodeId];
                return (
                  <li key={index}>
                    <strong>{diagnosticLabels[item.kind]}</strong>
                    <div>
                      {ids.map((id) => (
                        <button key={id} title={id} onClick={() => select([
                          ...[...selection].map((selectedId) => ({ id: selectedId, selected: false })),
                          { id, selected: true },
                        ])}>{elementName(id)} · {id.slice(0, 6)}</button>
                      ))}
                    </div>
                    {"distance" in item && <small>Gap {Number(item.distance.toFixed(2))} units</small>}
                    {"length" in item && <small>Shared length {Number(item.length.toFixed(2))} units</small>}
                    {"point" in item && <small>X {Number(item.point.x.toFixed(2))}, Y {Number(item.point.y.toFixed(2))}</small>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      <div className="diagram-inspector-status">
        <label className="diagram-field">
          Diagram name
          <input
            key={diagram.name}
            defaultValue={diagram.name}
            {...inputLimits.diagramName}
            onBlur={({ currentTarget }) => {
              const name = currentTarget.value.trim();
              if (name.length < inputLimits.diagramName.minLength || name === diagram.name) currentTarget.value = diagram.name;
              else dispatch({ type: "rename", name });
            }}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          />
        </label>
        {status}
      </div>
    </aside>
  );
}
