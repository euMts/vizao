import { useRef, useState, type PointerEvent } from "react";
import { ViewportPortal, useViewportStore } from "@xyflow/react";
import type { DiagramEdge, DiagramNode, EdgeSide, Point } from "../domain/schema";
import { editRoute, routeGrips, type RouteGrip } from "../geometry/route-editing";
import { resolveEndpoint } from "../geometry/routes";
import type { Segment } from "../geometry/primitives";
import type { useConnectionController } from "./connection-controls";
import { controlStyle } from "./control-metrics";
import type { ControlLifecycle } from "./control-session";
import type { EditorStore } from "./store";

type Grip = { kind: "endpoint"; side: EdgeSide; point: Point } | RouteGrip;
type Preview = { edge: DiagramEdge; grip: RouteGrip; point: Point };
type Session = {
  element: HTMLButtonElement;
  pointerId: number;
  start: Point;
  edge: DiagramEdge;
  segments: Segment[];
  from: Point;
  to: Point;
  grip: RouteGrip;
  changed: boolean;
};

function gripKey(grip: Grip) {
  if (grip.kind === "endpoint") return grip.side;
  return grip.kind === "curve" ? "curve" : `${grip.kind}-${grip.index}`;
}

function gripLabel(grip: Grip) {
  switch (grip.kind) {
    case "endpoint": return grip.side === "source" ? "Move connection origin" : "Move connection destination";
    case "curve": return "Adjust curve";
    case "segment": return `Adjust segment ${grip.index + 1}`;
    case "waypoint": return `Move waypoint ${grip.index + 1}`;
  }
}

export function useEdgeEditing(
  store: EditorStore,
  toCanvas: (point: Point) => Point,
  lifecycle: ControlLifecycle,
) {
  const active = useRef<Session | null>(null);
  const [preview, setPreview] = useState<Preview>();

  function clear() {
    const session = active.current;
    if (!session) return;
    active.current = null;
    if (session.element.hasPointerCapture(session.pointerId)) session.element.releasePointerCapture(session.pointerId);
    setPreview(undefined);
    lifecycle.end();
  }

  function start(event: PointerEvent<HTMLButtonElement>, edge: DiagramEdge, grip: RouteGrip, from: Point, to: Point, segments: Segment[]) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!lifecycle.begin({ mode: "route", cancel: clear })) return;
    active.current = {
      element: event.currentTarget, pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY },
      edge, from, to, grip, segments, changed: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function update(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const session = active.current;
    if (session?.pointerId !== event.pointerId) return;
    const { edge, grip, from, to, segments } = session;
    const { clientX: x, clientY: y } = event;
    if (!session.changed && Math.hypot(x - session.start.x, y - session.start.y) < 2) {
      if (commit) clear();
      return;
    }
    session.changed = true;
    const pointer = toCanvas({ x, y });
    const { dispatch } = store.getState();

    const segment = grip.kind === "segment" && edge.route.kind === "orthogonal" ? segments[grip.index] : undefined;
    const point = segment ? {
      x: segment.start.x === segment.end.x ? pointer.x : grip.point.x,
      y: segment.start.y === segment.end.y ? pointer.y : grip.point.y,
    } : pointer;
    const originalPosition = point.x === grip.point.x && point.y === grip.point.y;
    const route = originalPosition ? edge.route : editRoute(edge, segments, from, to, grip, point);
    if (commit) {
      clear();
      if (route !== edge.route) dispatch({ type: "updateEdge", id: edge.id, route });
    } else {
      setPreview({ edge: { ...edge, route }, grip, point });
    }
  }

  function lost(event: PointerEvent<HTMLButtonElement>) {
    if (active.current?.pointerId === event.pointerId) clear();
  }

  return { preview, start, update, lost };
}

export function ConnectionSelectionOverlay({ edge, nodes, segments, controller, connection }: {
  edge: DiagramEdge;
  nodes: ReadonlyMap<string, DiagramNode>;
  segments: Segment[];
  controller: ReturnType<typeof useEdgeEditing>;
  connection: Pick<ReturnType<typeof useConnectionController>, "preview" | "reconnect" | "update" | "finish" | "lost">;
}) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const from = segments[0]?.start ?? resolveEndpoint(edge.source, nodes)?.point;
  const to = segments.at(-1)?.end ?? resolveEndpoint(edge.target, nodes)?.point;
  if (!from || !to) return null;
  const preview = controller.preview;
  const editing = preview?.edge.id === edge.id;
  const reconnecting = connection.preview?.kind === "reconnect" && connection.preview.edge.id === edge.id
    ? connection.preview : undefined;
  const coincident = from.x === to.x && from.y === to.y;
  const endpoints: Grip[] = [{ kind: "endpoint", side: "source", point: from }, { kind: "endpoint", side: "target", point: to }];
  // When endpoints are very close, leave room for both endpoint controls.
  const grips = [
    ...routeGrips(edge, segments, from, to).filter(({ point }) =>
      Math.hypot(point.x - from.x, point.y - from.y) * zoom > 11 &&
      Math.hypot(point.x - to.x, point.y - to.y) * zoom > 11),
    ...endpoints,
  ];
  return (
    <ViewportPortal>
      <div className="diagram-edge-controls" style={controlStyle(zoom)} data-edge-controls={edge.id}>
        {grips.map((grip) => {
          const key = gripKey(grip);
          const draggedSide = grip.kind === "endpoint" && reconnecting?.side === grip.side;
          const reconnectPoint = reconnecting && grip.kind === "endpoint"
            ? (grip.side === "source" ? reconnecting.segments?.[0]?.start : reconnecting.segments?.at(-1)?.end) ??
              (draggedSide ? resolveEndpoint(reconnecting.edge[grip.side], nodes)?.point : undefined)
            : undefined;
          const routeActive = editing && gripKey(preview.grip) === key;
          const current = draggedSide || routeActive;
          const point = reconnectPoint ?? (routeActive ? preview.point : grip.point);
          const offset = coincident && !current && grip.kind === "endpoint"
            ? (grip.side === "source" ? -10 : 10) / zoom : 0;
          return <button type="button" key={key} tabIndex={-1}
            className="diagram-edge-grip nodrag nopan"
            data-grip-kind={grip.kind} data-grip={key} data-active={current}
            data-inactive={Boolean(preview && !current)}
            aria-label={gripLabel(grip)}
            style={{ left: point.x + offset, top: point.y }}
            onPointerDown={(event) => grip.kind === "endpoint"
              ? connection.reconnect(event, edge, grip.side)
              : controller.start(event, edge, grip, from, to, segments)}
            onPointerMove={grip.kind === "endpoint" ? connection.update : (event) => controller.update(event, false)}
            onPointerUp={grip.kind === "endpoint" ? connection.finish : (event) => controller.update(event, true)}
            onLostPointerCapture={grip.kind === "endpoint" ? connection.lost : controller.lost}
          />;
        })}
      </div>
    </ViewportPortal>
  );
}
