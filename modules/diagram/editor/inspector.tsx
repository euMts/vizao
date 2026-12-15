import { useId, useMemo, useState, type ReactNode } from "react";
import { inputLimits } from "../../../lib/input-limits";
import { shapeCapabilities } from "../domain/capabilities";
import { analyzeDiagram, type Diagnostic } from "../geometry/analysis";
import { pointAt } from "../geometry/primitives";
import { getEdgeLength, getEdgeSegments } from "../geometry/routes";
import { DEFAULT_EDGE_STROKE_WIDTH, DEFAULT_RECTANGLE_FILL, type Diagram, type DiagramEdge, type DiagramNode, type Point } from "../domain/schema";
import type { EditorState, EditorStore } from "./store";

type Dispatch = EditorState["dispatch"];

function NumberField({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  return (
    <label className="diagram-field">
      {label}
      <input
        key={value}
        type="number"
        step="any"
        min={min}
        max={max}
        defaultValue={value}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={({ currentTarget }) => {
          const next = currentTarget.valueAsNumber;
          if (currentTarget.validity.valid && Number.isFinite(next) && next !== value) onChange(next);
          else currentTarget.value = String(value);
        }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
    </label>
  );
}

export function NodeFields({ node, dispatch }: { node: DiagramNode; dispatch: Dispatch }) {
  const { id, data, size, style } = node;
  const { minSize } = shapeCapabilities[node.type];
  return (
    <>
      <h2>Rectangle</h2>
      <label className="diagram-field">
        Title
        <input
          value={data.label}
          maxLength={inputLimits.cardTitle.maxLength}
          onChange={(event) => dispatch({ type: "updateNode", id, label: event.target.value, style })}
        />
      </label>
      <label className="diagram-color">
        Fill
        <input type="color" value={style.fill ?? DEFAULT_RECTANGLE_FILL} onChange={(event) => dispatch({
          type: "updateNode", id, label: data.label, style: { ...style, fill: event.target.value },
        })} />
      </label>
      <div className="diagram-fields">
        <NumberField label="Width" value={size.width} min={minSize.width} max={inputLimits.dimension.max} onChange={(width) => dispatch({ type: "resizeNode", id, size: { ...size, width } })} />
        <NumberField label="Height" value={size.height} min={minSize.height} max={inputLimits.dimension.max} onChange={(height) => dispatch({ type: "resizeNode", id, size: { ...size, height } })} />
      </div>
      <NumberField label="Rotation (degrees)" value={node.rotation ?? 0} {...inputLimits.rotation} onChange={(rotation) => dispatch({ type: "rotateNode", id, rotation })} />
    </>
  );
}

function EdgeFields({ edge, diagram, dispatch }: { edge: DiagramEdge; diagram: Diagram; dispatch: Dispatch }) {
  const { id, route, style } = edge;
  const nodes = useMemo(() => new Map(diagram.nodes.map((node) => [node.id, node])), [diagram.nodes]);
  const label = (endpoint: DiagramEdge["source"]) => endpoint.kind === "free"
    ? "Free point"
    : nodes.get(endpoint.nodeId)?.data.label || "Rectangle";
  const update = (nextRoute = route, nextStyle = style) => dispatch({ type: "updateEdge", id, route: nextRoute, style: nextStyle });
  const manual = (waypoints: Point[]) => update({ mode: "manual", kind: route.kind === "polyline" ? "polyline" : "orthogonal", waypoints });
  const routeType = route.mode === "manual" && route.kind === "orthogonal" ? "manual" : route.kind;

  function setRoute(mode: string) {
    if (mode === "manual" || mode === "polyline") {
      const kind = mode === "manual" ? "orthogonal" : "polyline";
      const segments = getEdgeSegments(kind === "orthogonal" ? { ...edge, route: { mode: "auto", kind } } : edge, nodes);
      const waypoints = route.kind === "curved" && kind === "polyline" && segments.length > 2
        ? [segments[Math.floor(segments.length / 2)].start]
        : segments.length > 1 ? segments.slice(0, -1).map(({ end }) => end) : segments.map((segment) => pointAt(segment, 0.5));
      update({ mode: "manual", kind, waypoints });
    } else {
      update({ mode: "auto", kind: mode === "straight" || mode === "curved" ? mode : "orthogonal" });
    }
  }

  function insertWaypoint(index: number) {
    if (route.mode !== "manual" || route.kind === "curved") return;
    const segments = getEdgeSegments(edge, nodes);
    const start = route.waypoints[index - 1] ?? segments[0]?.start;
    const end = route.waypoints[index] ?? segments.at(-1)?.end;
    const fallback = edge.source.kind === "free" ? edge.source.point : nodes.get(edge.source.nodeId)?.position ?? { x: 0, y: 0 };
    const point = start && end && (start.x !== end.x || start.y !== end.y)
      ? pointAt({ start, end }, 0.5)
      : { x: (start ?? fallback).x + 20, y: (start ?? fallback).y + 20 };
    manual([...route.waypoints.slice(0, index), point, ...route.waypoints.slice(index)]);
  }

  return (
    <>
      <h2>Connection</h2>
      <p className="diagram-muted">{label(edge.source)} → {label(edge.target)}</p>
      <label className="diagram-field">
        Route
        <select value={routeType} onChange={(event) => setRoute(event.target.value)}>
          <option value="orthogonal">Automatic orthogonal</option>
          <option value="straight">Straight line</option>
          <option value="manual">Manual orthogonal</option>
          <option value="polyline">Polyline</option>
          <option value="curved">Curved</option>
        </select>
      </label>
      <div className="diagram-fields">
        <label className="diagram-field">
          Stroke
          <input type="color" value={style.stroke ?? "#496159"} onChange={(event) => update(route, { ...style, stroke: event.target.value })} />
        </label>
        <NumberField label="Width" value={style.strokeWidth ?? DEFAULT_EDGE_STROKE_WIDTH} min={inputLimits.strokeWidth.editorMin} max={inputLimits.strokeWidth.max} onChange={(strokeWidth) => update(route, { ...style, strokeWidth })} />
      </div>
      <label className="diagram-checkbox">
        <input type="checkbox" checked={style.arrowEnd ?? true} onChange={(event) => update(route, { ...style, arrowEnd: event.target.checked })} />
        Arrow at end
      </label>
      <p className="diagram-muted">Length {Number(getEdgeLength(edge, nodes).toFixed(2))} units</p>
      {route.mode === "manual" && route.kind === "curved" && (
        <button onClick={() => setRoute("curved")}>Reset curve</button>
      )}
      {route.mode === "manual" && route.kind !== "curved" && (
        <section className="diagram-waypoints">
          <h3>Waypoints</h3>
          <p className="diagram-muted">Coordinates are in canvas units.</p>
          {route.waypoints.map((point, index) => (
            <fieldset key={index} className="diagram-waypoint-fields">
              <legend>Point {index + 1}</legend>
              <div className="diagram-fields">
                {(["x", "y"] as const).map((axis) => (
                  <NumberField key={axis} label={axis.toUpperCase()} value={point[axis]} {...inputLimits.coordinate} onChange={(value) => {
                    manual(route.waypoints.map((item, itemIndex) => itemIndex === index ? { ...item, [axis]: value } : item));
                  }} />
                ))}
              </div>
              <div className="diagram-waypoint-actions">
                <button onClick={() => insertWaypoint(index)}>Insert before</button>
                <button onClick={() => manual(route.waypoints.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>
              </div>
            </fieldset>
          ))}
          <div className="diagram-waypoint-actions">
            <button onClick={() => insertWaypoint(route.waypoints.length)}>Add waypoint</button>
            <button onClick={() => setRoute(route.kind === "polyline" ? "straight" : "orthogonal")}>Reset route</button>
          </div>
        </section>
      )}
    </>
  );
}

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
  const [tab, setTab] = useState<"properties" | "geometry">("properties");
  const [clearance, setClearance] = useState(0);
  const diagnostics = useMemo(() => analyzeDiagram(diagram, { clearance }), [diagram, clearance]);
  const heading = useId();
  const { dispatch, select } = store.getState();
  const id = selection.size === 1 ? selection.values().next().value : undefined;
  const selectedNode = diagram.nodes.find((node) => node.id === id);
  const selectedEdge = diagram.edges.find((edge) => edge.id === id);

  function elementName(id: string) {
    return diagram.nodes.find((node) => node.id === id)?.data.label ||
      (diagram.nodes.some((node) => node.id === id) ? "Rectangle" : "Connection");
  }

  return (
    <aside className="diagram-inspector" aria-label="Diagram inspector">
      <div className="diagram-tabs">
        <button aria-pressed={tab === "properties"} onClick={() => setTab("properties")}>Properties</button>
        <button aria-pressed={tab === "geometry"} onClick={() => setTab("geometry")}>Geometry <span>{diagnostics.length}</span></button>
      </div>
      <div className="diagram-inspector-content">
        {tab === "properties" && (
          selectedNode ? <NodeFields key={id} node={selectedNode} dispatch={dispatch} />
          : selectedEdge ? <EdgeFields key={id} edge={selectedEdge} diagram={diagram} dispatch={dispatch} />
          : (
            <>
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
              <p className="diagram-muted">Select one element to edit its properties.</p>
            </>
          )
        )}
        {tab === "geometry" && (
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
        )}
      </div>
      {status && <div className="diagram-inspector-status">{status}</div>}
    </aside>
  );
}
