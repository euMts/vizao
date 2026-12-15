import { inputLimits } from "../../../lib/input-limits";
import { shapes } from "../domain/shapes";
import type { DiagramEdge, DiagramNode, Point } from "../domain/schema";
import { pointAt } from "../geometry/primitives";
import { getEdgeLength, getEdgeSegments } from "../geometry/routes";
import { NumberField } from "./number-field";
import type { EditorState } from "./store";

export function RouteFields({ edge, nodes, edges, dispatch }: {
  edge: DiagramEdge;
  nodes: ReadonlyMap<string, DiagramNode>;
  edges: ReadonlyMap<string, DiagramEdge>;
  dispatch: EditorState["dispatch"];
}) {
  const { id, route } = edge;
  function label(endpoint: DiagramEdge["source"]) {
    if (endpoint.kind === "free") return "Free point";
    const node = nodes.get(endpoint.nodeId);
    return node ? node.data.label || shapes[node.type].name : "Shape";
  }
  const update = (nextRoute: DiagramEdge["route"]) => dispatch({ type: "updateEdge", id, route: nextRoute });
  const manual = (waypoints: Point[]) => update({ mode: "manual", kind: route.kind === "polyline" ? "polyline" : "orthogonal", waypoints });
  const routeType = route.mode === "manual" && route.kind === "orthogonal" ? "manual" : route.kind;

  function setRoute(mode: string) {
    if (mode === "manual" || mode === "polyline") {
      const kind = mode === "manual" ? "orthogonal" : "polyline";
      const segments = getEdgeSegments(kind === "orthogonal" ? { ...edge, route: { mode: "auto", kind } } : edge, nodes, edges);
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
    const segments = getEdgeSegments(edge, nodes, edges);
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
      <p className="diagram-muted">{edge.branch && !edge.routingReversed ? "Branch" : label(edge.source)} → {edge.branch && edge.routingReversed ? "Branch" : label(edge.target)}</p>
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
      <p className="diagram-muted">Length {Number(getEdgeLength(edge, nodes, edges).toFixed(2))} units</p>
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
