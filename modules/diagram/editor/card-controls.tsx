import { useRef, type PointerEvent } from "react";
import { useReactFlow } from "@xyflow/react";
import { shapeCapabilities } from "../domain/capabilities";
import type { DiagramNode, Point } from "../domain/schema";
import { getNodeCenter } from "../geometry/primitives";
import { resizeFromGrip, type ResizeDirection } from "../geometry/resize";
import type { ControlLifecycle } from "./control-session";

const grips = [
  ["top", { x: 0, y: -1 }],
  ["right", { x: 1, y: 0 }],
  ["bottom", { x: 0, y: 1 }],
  ["left", { x: -1, y: 0 }],
  ["top left", { x: -1, y: -1 }],
  ["top right", { x: 1, y: -1 }],
  ["bottom left", { x: -1, y: 1 }],
  ["bottom right", { x: 1, y: 1 }],
] as const satisfies readonly [string, ResizeDirection][];

export type CardGeometry = Pick<DiagramNode, "position" | "size" | "rotation">;
type Gesture = {
  start: Point;
  pointerId: number;
  element: HTMLButtonElement;
  node: DiagramNode;
  grip?: ResizeDirection;
  next?: CardGeometry;
};

function angle(center: Point, point: Point) {
  return Math.atan2(point.y - center.y, point.x - center.x) * 180 / Math.PI;
}

function resizeCursor(grip: ResizeDirection, rotation: number) {
  const heading = angle({ x: 0, y: 0 }, grip) + rotation;
  const index = Math.round((heading + 360) / 45) % 4;
  return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][index];
}

export function SelectionOverlay({ node, lifecycle, onGeometry, onFit }: {
  node: DiagramNode;
  lifecycle: ControlLifecycle;
  onGeometry: (id: string, change: CardGeometry | null, commit: boolean) => void;
  onFit?: (grip: ResizeDirection) => void;
}) {
  const flow = useReactFlow();
  const gesture = useRef<Gesture | null>(null);
  const toCanvas = (event: PointerEvent) => flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
  const capabilities = shapeCapabilities[node.type];

  function end(commit: boolean) {
    const initial = gesture.current;
    if (!initial) return;
    gesture.current = null;
    if (initial.element.hasPointerCapture(initial.pointerId)) initial.element.releasePointerCapture(initial.pointerId);
    const next = initial.next;
    if (next) {
      const changed = next.position.x !== initial.node.position.x || next.position.y !== initial.node.position.y ||
        next.size.width !== initial.node.size.width || next.size.height !== initial.node.size.height ||
        (next.rotation ?? 0) !== (initial.node.rotation ?? 0);
      onGeometry(initial.node.id, commit && changed ? next : null, commit && changed);
    }
    lifecycle.end();
  }

  function start(event: PointerEvent<HTMLButtonElement>, grip?: ResizeDirection) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!lifecycle.begin({ mode: grip ? "resize" : "rotate", cancel: () => end(false) })) return;
    gesture.current = { start: toCanvas(event), pointerId: event.pointerId, element: event.currentTarget, node, grip };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const initial = gesture.current;
    if (initial?.pointerId !== event.pointerId) return;
    const point = toCanvas(event);
    const { grip, node, start } = initial;
    if (grip) {
      initial.next = resizeFromGrip(node, grip, { x: point.x - start.x, y: point.y - start.y }, event.shiftKey);
    } else {
      const center = getNodeCenter(node);
      const degrees = (node.rotation ?? 0) + angle(center, point) - angle(center, start);
      initial.next = { position: node.position, size: node.size, rotation: Math.round((degrees + 540) % 360 - 180) };
    }
    onGeometry(node.id, initial.next, false);
  }

  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    const initial = gesture.current;
    if (initial?.pointerId !== event.pointerId) return;
    if (initial.next) move(event);
    end(true);
  };
  const lost = (event: PointerEvent<HTMLButtonElement>) => {
    if (gesture.current?.pointerId === event.pointerId) end(false);
  };

  return (
    <div className="diagram-selection-overlay">
      {capabilities.resize && grips.map(([name, grip]) => {
        const corner = grip.x !== 0 && grip.y !== 0;
        return <button type="button" key={name}
          className={`diagram-resizer ${corner ? "diagram-resize-corner" : "diagram-resize-side"} nodrag nopan`}
          data-grip={name} tabIndex={-1} aria-label={`Resize ${name}`}
          style={{ left: `${(grip.x + 1) * 50}%`, top: `${(grip.y + 1) * 50}%`, cursor: resizeCursor(grip, node.rotation ?? 0) }}
          onPointerDown={(event) => {
            if (onFit && event.detail > 1) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            start(event, grip);
          }}
          onDoubleClick={onFit ? (event) => {
            event.preventDefault();
            event.stopPropagation();
            onFit(grip);
          } : undefined}
          onPointerMove={move} onPointerUp={finish} onLostPointerCapture={lost}
        />;
      })}
      {capabilities.rotate && (
        <button type="button" className="diagram-rotator nodrag nopan" tabIndex={-1} aria-label="Rotate card"
          onPointerDown={(event) => start(event)} onPointerMove={move}
          onPointerUp={finish} onLostPointerCapture={lost}
        ><span aria-hidden="true">↻</span></button>
      )}
    </div>
  );
}
