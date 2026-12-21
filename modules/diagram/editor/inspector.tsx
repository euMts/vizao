import { useId, useMemo, useState, type RefObject } from "react";
import { inputLimits } from "../../../lib/input-limits";
import { isContainer, isEffectivelyHidden } from "../domain/membership";
import { shapes } from "../domain/shapes";
import type { Diagram } from "../domain/schema";
import { analyzeDiagram, geometrySeverity, type Diagnostic } from "../geometry/analysis";
import type { RouteIndex } from "../geometry/route-index";
import { NumberField } from "./number-field";
import { Icon } from "./property-controls";
import type { EditorStore } from "./store";

const diagnosticLabels: Record<Diagnostic["kind"], string> = {
  "node-overlap": "Overlapping shapes",
  "container-overflow": "Card outside its container’s content area",
  "node-clearance": "Shapes too close",
  "edge-crossing": "Crossing connections",
  "edge-touch": "Touching connections",
  "edge-overlap": "Overlapping segments",
  "edge-proximity": "Parallel connections too close",
  "edge-node-intersection": "Connection passes through a shape",
  "edge-node-clearance": "Connection touches a shape or its clearance",
};

export function Inspector({ id, open, onClose, closeButton, diagram, selection, store, routes }: {
  id: string;
  open: boolean;
  onClose: () => void;
  closeButton: RefObject<HTMLButtonElement | null>;
  diagram: Diagram;
  selection: ReadonlySet<string>;
  store: EditorStore;
  routes: RouteIndex;
}) {
  const [clearance, setClearance] = useState(0);
  const { nodes: cards, edges } = diagram;
  const diagnostics = useMemo(() => analyzeDiagram({ nodes: cards, edges }, { clearance, routes }), [cards, edges, clearance, routes]);
  const heading = useId();
  const nodes = useMemo(() => new Map(cards.map((node) => [node.id, node])), [cards]);
  const { select } = store.getState();

  function elementName(id: string) {
    const node = nodes.get(id);
    return node ? node.data.label || shapes[node.type].name : "Connection";
  }

  return (
    <aside id={id} data-open={open} className="diagram-inspector" aria-labelledby={heading}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          onClose();
        }
      }}>
      <header className="diagram-inspector-header">
        <h2 id={heading}>Geometry</h2>
        {diagnostics.length > 0 && <span className="diagram-count">{diagnostics.length}</span>}
        <button type="button" className="diagram-inspector-close" ref={closeButton} aria-label="Close Geometry" title="Close Geometry" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div className="diagram-inspector-content">
        <NumberField label="Clearance (canvas units)" value={clearance} {...inputLimits.geometryClearance} onChange={setClearance} />
        {(cards.some((node) => node.hidden || isEffectivelyHidden(cards, node.id)) || cards.some(isContainer)) && (
          <p className="diagram-geometry-note">Diagnostics include hidden elements and container frames. Routing ignores hidden elements and does not treat architecture containers as obstacles.</p>
        )}
        {diagnostics.length === 0 ? <p className="diagram-geometry-ok">No geometry issues found.</p> : (
          <ul className="diagram-diagnostics">
            {diagnostics.map((item, index) => {
              const ids = "nodeIds" in item ? item.nodeIds : "edgeIds" in item ? item.edgeIds : [item.edgeId, item.nodeId];
              return (
                <li key={index}>
                  <strong>{diagnosticLabels[item.kind]}</strong>
                  <small>{geometrySeverity(item, { nodes: cards, edges })}</small>
                  <div>
                    {ids.map((id) => (
                      <button key={id} title={id} onClick={() => select([
                        ...[...selection].map((selectedId) => ({ id: selectedId, selected: false })),
                        { id, selected: true },
                      ])}>{elementName(id)} · {id.slice(0, 6)}</button>
                    ))}
                  </div>
                  {"distance" in item && item.kind !== "container-overflow" && <small>Gap {Number(item.distance.toFixed(2))} units</small>}
                  {"length" in item && <small>Shared length {Number(item.length.toFixed(2))} units</small>}
                  {"point" in item && <small>X {Number(item.point.x.toFixed(2))}, Y {Number(item.point.y.toFixed(2))}</small>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
