import { Fragment, useCallback, useRef, useState, type PointerEvent, type RefObject } from "react";
import { Handle, Position } from "@xyflow/react";
import { shapes } from "../domain/shapes";
import { shapeCapabilities } from "../domain/capabilities";
import { attachmentLocation, type AttachedEndpoint, type DiagramEdge, type DiagramNode, type EdgeSide, type Point } from "../domain/schema";
import { resolvePerimeterAnchor } from "../geometry/primitives";
import { pickBranchReference } from "../geometry/branch-routes";
import { getEdgeSegments } from "../geometry/routes";
import { connectionDropCommand, resolveConnectionDrag, resolveConnectionStart, type ConnectionDraftState } from "./connection-drag";
import { controlMetrics } from "./control-metrics";
import type { ControlLifecycle } from "./control-session";
import type { EditorStore } from "./store";

type Session = {
  draft: ConnectionDraftState;
  pointerId: number;
  element: HTMLElement;
  start: Point;
  moved: boolean;
};

function isOverCanvas(event: PointerEvent<HTMLElement>, canvas: HTMLDivElement | null) {
  const hit = event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY);
  return Boolean(hit && canvas?.contains(hit) && hit.closest(".react-flow__renderer"));
}

export function useConnectionController(
  store: EditorStore,
  canvas: RefObject<HTMLDivElement | null>,
  toCanvas: (point: Point) => Point,
  getZoom: () => number,
  lifecycle: ControlLifecycle,
) {
  const [preview, setPreview] = useState<ConnectionDraftState>();
  const active = useRef<Session | null>(null);

  const clear = useCallback(() => {
    const session = active.current;
    if (!session) return;
    active.current = null;
    if (session.element.hasPointerCapture(session.pointerId)) session.element.releasePointerCapture(session.pointerId);
    setPreview(undefined);
    lifecycle.end();
  }, [lifecycle]);

  const begin = useCallback((event: PointerEvent<HTMLElement>, draft: ConnectionDraftState) => {
    const primaryDown = event.type === "pointermove" ? (event.buttons & 1) === 1 : event.button === 0;
    if (!primaryDown) return;
    event.preventDefault();
    event.stopPropagation();
    const mode = draft.kind === "create" ? "connect" : "reconnect";
    if (!lifecycle.begin({ mode, cancel: clear })) return;
    active.current = {
      draft,
      pointerId: event.pointerId,
      element: event.currentTarget,
      start: { x: event.clientX, y: event.clientY },
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPreview(draft);
  }, [clear, lifecycle]);

  const start = useCallback((event: PointerEvent<HTMLElement>, source: AttachedEndpoint) => {
    const node = store.getState().diagram.nodes.find(({ id }) => id === source.nodeId);
    if (!attachmentLocation(source, node)) return;
    const target = { kind: "free" as const, point: toCanvas({ x: event.clientX, y: event.clientY }) };
    begin(event, {
      kind: "create",
      side: "target",
      edge: { id: crypto.randomUUID(), source, target, route: { mode: "auto", kind: "orthogonal" }, style: {}, avoidObstacles: true },
    });
  }, [begin, store, toCanvas]);

  const startAt = useCallback((event: PointerEvent<HTMLElement>, parentId?: string, alreadyMoved = false) => {
    const zoom = getZoom();
    const point = toCanvas({ x: event.clientX, y: event.clientY });
    const { diagram } = store.getState();
    const parent = diagram.edges.find(({ id }) => id === parentId);
    if (parent) {
      const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
      const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
      const branch = pickBranchReference(parent, getEdgeSegments(parent, nodes, edges), point, controlMetrics.edgeHandleHitArea / (2 * zoom));
      if (!branch) return false;
      const endpoint = { kind: "free" as const, point };
      begin(event, { kind: "create", side: "target", edge: {
        id: crypto.randomUUID(), source: endpoint, target: endpoint, branch,
        route: { mode: "auto", kind: "orthogonal" }, style: {},
      } });
      if (alreadyMoved && active.current?.pointerId === event.pointerId) active.current.moved = true;
      return true;
    }
    const source = resolveConnectionStart(diagram.nodes, point,
      controlMetrics.connectionCaptureRadius / zoom, controlMetrics.connectionMagnetRadius / zoom);
    if (!source) return false;
    start(event, source);
    return true;
  }, [begin, getZoom, start, store, toCanvas]);

  const reconnect = useCallback((event: PointerEvent<HTMLButtonElement>, edge: DiagramEdge, side: EdgeSide) => {
    begin(event, { kind: "reconnect", edge, side });
  }, [begin]);

  const sample = useCallback((event: PointerEvent<HTMLElement>, commit: boolean) => {
    const session = active.current;
    if (session?.pointerId !== event.pointerId) return;
    const moved = session.moved || Math.hypot(event.clientX - session.start.x, event.clientY - session.start.y) >= 2;
    const insideCanvas = isOverCanvas(event, canvas.current);
    if (!moved || (commit && !insideCanvas)) {
      if (commit) clear();
      return;
    }

    const { diagram, dispatch } = store.getState();
    const { draft } = session;
    const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
    const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
    const pointer = toCanvas({ x: event.clientX, y: event.clientY });
    const zoom = getZoom();
    const next = resolveConnectionDrag(draft, nodes, pointer,
      insideCanvas ? controlMetrics.connectionCaptureRadius / zoom : -1, controlMetrics.connectionMagnetRadius / zoom, edges);
    if (!commit) {
      session.moved = true;
      setPreview(next);
      return;
    }

    clear();
    if (draft.kind === "reconnect" && !diagram.edges.includes(draft.edge)) return;
    const command = connectionDropCommand(draft.edge, next);
    if (command) dispatch(command);
  }, [canvas, clear, getZoom, store, toCanvas]);

  const update = useCallback((event: PointerEvent<HTMLElement>) => sample(event, false), [sample]);
  const finish = useCallback((event: PointerEvent<HTMLElement>) => sample(event, true), [sample]);

  const lost = useCallback((event: PointerEvent<HTMLElement>) => {
    if (active.current?.pointerId === event.pointerId) clear();
  }, [clear]);
  return { preview, start, startAt, reconnect, update, finish, lost };
}

type Controller = Pick<ReturnType<typeof useConnectionController>, "start" | "update" | "finish" | "lost">;
const position = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

export function ConnectionHandles({ node, zoom, enabled, target, controller }: {
  node: DiagramNode;
  zoom: number;
  enabled: boolean;
  target?: AttachedEndpoint;
  controller: Controller;
}) {
  const location = target && attachmentLocation(target, node);
  const point = location && resolvePerimeterAnchor(node, location).point;
  return <>
    {node.ports.map((port) => {
      const anchor = resolvePerimeterAnchor(node, port);
      const offset = controlMetrics.connectionHandleOffset / zoom;
      const left = anchor.point.x - node.position.x;
      const top = anchor.point.y - node.position.y;
      return (
        <Fragment key={port.id}>
          <Handle id={port.id} position={position[port.side]} type="source" isConnectable={false}
            className="diagram-anchor-sensor" style={{ left, top, right: "auto", bottom: "auto", transform: "translate(-50%, -50%)" }} />
          {enabled && shapeCapabilities[node.type].connect && (
            <button type="button" tabIndex={-1} className="diagram-port-control nodrag nopan"
              data-port-id={port.id}
              aria-label={`${node.data.label || shapes[node.type].name} ${port.side} port`}
              style={{ left: left + anchor.normal.x * offset, top: top + anchor.normal.y * offset }}
              onPointerDown={(event) => controller.start(event, { kind: "attached", nodeId: node.id, portId: port.id })}
              onPointerMove={controller.update}
              onPointerUp={controller.finish}
              onPointerCancel={controller.lost}
              onLostPointerCapture={controller.lost}
            />
          )}
        </Fragment>
      );
    })}
    {point && <span className="diagram-snap-anchor" aria-hidden="true"
      style={{ left: point.x - node.position.x, top: point.y - node.position.y }} />}
  </>;
}
