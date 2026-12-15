import { Fragment, useCallback, useRef, useState, type PointerEvent, type RefObject } from "react";
import { Handle, Position } from "@xyflow/react";
import { shapeCapabilities } from "../domain/capabilities";
import { sameAnchor, type AttachedEndpoint, type DiagramEdge, type DiagramNode, type EdgeEndpoint, type EdgeSide, type Point } from "../domain/schema";
import { distanceBetweenPoints, distanceToNode, resolveAnchor } from "../geometry/primitives";
import { reanchorEdge } from "../geometry/routes";
import { controlMetrics } from "./control-metrics";
import type { ControlLifecycle } from "./control-session";
import type { EditorStore } from "./store";

type ConnectionPreview = {
  kind: "create" | "reconnect";
  edge: DiagramEdge;
  side: EdgeSide;
  snapped?: AttachedEndpoint;
};

type Session = {
  preview: ConnectionPreview;
  original: DiagramEdge;
  pointerId: number;
  element: HTMLButtonElement;
  start: Point;
  moved: boolean;
};

function findConnectionTarget(nodes: readonly DiagramNode[], pointer: Point, fixed: EdgeEndpoint, radius: number) {
  let nearest = Infinity;
  let target: AttachedEndpoint | undefined;
  for (const node of nodes) {
    if (!shapeCapabilities[node.type].connect || distanceToNode(pointer, node) > radius) continue;
    for (const { id } of node.ports) {
      const candidate: AttachedEndpoint = { kind: "attached", nodeId: node.id, portId: id };
      if (sameAnchor(fixed, candidate)) continue;
      const anchor = resolveAnchor(node, id);
      if (!anchor) continue;
      const distance = distanceBetweenPoints(pointer, anchor.point);
      if (fixed.kind === "attached" && fixed.nodeId === node.id && distance > radius) continue;
      if (distance < nearest) {
        nearest = distance;
        target = candidate;
      }
    }
  }
  return target;
}

function isOverCanvas(event: PointerEvent<HTMLButtonElement>, canvas: HTMLDivElement | null) {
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
  const [preview, setPreview] = useState<ConnectionPreview>();
  const active = useRef<Session | null>(null);

  const clear = useCallback(() => {
    const session = active.current;
    if (!session) return;
    active.current = null;
    if (session.element.hasPointerCapture(session.pointerId)) session.element.releasePointerCapture(session.pointerId);
    setPreview(undefined);
    lifecycle.end();
  }, [lifecycle]);

  const begin = useCallback((event: PointerEvent<HTMLButtonElement>, preview: ConnectionPreview) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const mode = preview.kind === "create" ? "connect" : "reconnect";
    if (!lifecycle.begin({ mode, cancel: clear })) return;
    active.current = {
      preview,
      original: preview.edge,
      pointerId: event.pointerId,
      element: event.currentTarget,
      start: { x: event.clientX, y: event.clientY },
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPreview(preview);
  }, [clear, lifecycle]);

  const start = useCallback((event: PointerEvent<HTMLButtonElement>, source: AttachedEndpoint) => {
    const node = store.getState().diagram.nodes.find(({ id }) => id === source.nodeId);
    if (!node || !resolveAnchor(node, source.portId)) return;
    const target = { kind: "free" as const, point: toCanvas({ x: event.clientX, y: event.clientY }) };
    begin(event, {
      kind: "create",
      side: "target",
      edge: { id: crypto.randomUUID(), source, target, route: { mode: "auto", kind: "orthogonal" }, style: {} },
    });
  }, [begin, store, toCanvas]);

  const reconnect = useCallback((event: PointerEvent<HTMLButtonElement>, edge: DiagramEdge, side: EdgeSide) => {
    begin(event, { kind: "reconnect", edge, side });
  }, [begin]);

  const update = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const session = active.current;
    if (session?.pointerId !== event.pointerId) return;
    if (!session.moved && Math.hypot(event.clientX - session.start.x, event.clientY - session.start.y) < 2) return;
    const { diagram } = store.getState();
    const { kind, side } = session.preview;
    const pointer = toCanvas({ x: event.clientX, y: event.clientY });
    const fixed = session.original[side === "source" ? "target" : "source"];
    const snapped = isOverCanvas(event, canvas.current)
      ? findConnectionTarget(diagram.nodes, pointer, fixed, controlMetrics.connectionSnapRadius / getZoom())
      : undefined;
    const endpoint = snapped ?? { kind: "free" as const, point: pointer };
    const edge = kind === "reconnect"
      ? reanchorEdge(session.original, side, endpoint, new Map(diagram.nodes.map((node) => [node.id, node])))
      : { ...session.original, [side]: endpoint };
    session.preview = { kind, edge, side, snapped };
    session.moved = true;
    setPreview(session.preview);
  }, [canvas, getZoom, store, toCanvas]);

  const finish = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const session = active.current;
    if (session?.pointerId !== event.pointerId) return;
    const { preview, original, moved } = session;
    const insideCanvas = isOverCanvas(event, canvas.current);
    clear();
    if (!insideCanvas || !moved) return;
    const { dispatch } = store.getState();
    if (preview.kind === "create") {
      if (preview.snapped) dispatch({ type: "connectPorts", edge: preview.edge });
    } else {
      const endpoint = preview.edge[preview.side];
      const previous = original[preview.side];
      if (sameAnchor(previous, endpoint) || (previous.kind === "free" && endpoint.kind === "free" &&
        previous.point.x === endpoint.point.x && previous.point.y === endpoint.point.y)) return;
      dispatch({ type: "reconnectEdge", id: preview.edge.id, side: preview.side, endpoint });
    }
  }, [canvas, clear, store]);

  const lost = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    if (active.current?.pointerId === event.pointerId) clear();
  }, [clear]);
  return { preview, start, reconnect, update, finish, lost };
}

type Controller = Pick<ReturnType<typeof useConnectionController>, "start" | "update" | "finish" | "lost">;
const position = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

export function ConnectionHandles({ node, zoom, enabled, targetPort, controller }: {
  node: DiagramNode;
  zoom: number;
  enabled: boolean;
  targetPort?: string;
  controller: Controller;
}) {
  return node.ports.map((port) => {
    const anchor = resolveAnchor(node, port.id);
    if (!anchor) return null;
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
            aria-label={`${node.data.label || "Rectangle"} ${port.side} port`}
            style={{ left: left + anchor.normal.x * offset, top: top + anchor.normal.y * offset }}
            onPointerDown={(event) => controller.start(event, { kind: "attached", nodeId: node.id, portId: port.id })}
            onPointerMove={controller.update}
            onPointerUp={controller.finish}
            onLostPointerCapture={controller.lost}
          />
        )}
        {targetPort === port.id && <span className="diagram-snap-anchor" style={{ left, top }} aria-hidden="true" />}
      </Fragment>
    );
  });
}
