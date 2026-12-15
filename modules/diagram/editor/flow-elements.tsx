import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Handle, Position, useUpdateNodeInternals, useViewportStore, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import { inputLimits } from "../../../lib/input-limits";
import type { AttachedEndpoint, DiagramNode } from "../domain/schema";
import { outlinePoints, shapes } from "../domain/shapes";
import { SelectionOverlay, type CardGeometry } from "./card-controls";
import { ConnectionHandles } from "./connection-controls";
import { ConnectionPath, type edgeGeometry } from "./connection-path";
import { controlStyle } from "./control-metrics";
import type { ControlLifecycle } from "./control-session";

type CardNode = Node<{
  node: DiagramNode;
  editing: boolean;
  finishEditing: (id: string, label: string) => void;
  onGeometry: (id: string, change: CardGeometry | null, commit: boolean) => void;
  lifecycle: ControlLifecycle;
  connector: Parameters<typeof ConnectionHandles>[0]["controller"];
  target?: AttachedEndpoint;
}, "shape">;
export type EndpointAnchorNode = Node<Record<string, never>, "endpointAnchor">;
export type FlowNode = CardNode | EndpointAnchorNode;
export type FlowEdge = Edge<ReturnType<typeof edgeGeometry>, "diagram">;

function CardText({ label, editing, onCommit, ariaLabel = "Card content" }: {
  label: string;
  editing: boolean;
  onCommit: (label: string) => void;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = useState(label);
  const input = useRef<HTMLTextAreaElement>(null);
  const text = editing ? draft : label;

  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    field.select();
    field.scrollTop = 0;
  }, []);

  return (
    <div className="diagram-card-text">
      <span aria-hidden={editing || undefined} className={editing ? "diagram-card-text-measure" : undefined}>
        {text}{(!text || text.endsWith("\n")) && "\u200b"}
      </span>
      {editing && <textarea ref={input} className="diagram-card-input nodrag nopan" aria-label={ariaLabel}
        rows={1} value={draft} maxLength={inputLimits.cardTitle.maxLength}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => onCommit(draft)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            event.currentTarget.closest<HTMLElement>(".react-flow__node")?.focus({ preventScroll: true });
          }
        }} />}
    </div>
  );
}

const Shape = memo(function Shape({ data: { node, editing, finishEditing, onGeometry, lifecycle, connector, target }, selected, isConnectable }: NodeProps<CardNode>) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const updateNodeInternals = useUpdateNodeInternals();
  const { id, rotation } = node;
  const shape = shapes[node.type];
  const capabilities = shape.capabilities;
  const style = { ...shape.style, ...node.style };
  const { width, height } = node.size;
  const box = shape.rectangularPerimeter && !shape.details.length;
  const plainText = !capabilities.fill && !capabilities.border;
  const fill = `rgb(from ${style.fill} r g b / ${style.fillOpacity}%)`;
  const border = `rgb(from ${style.border} r g b / ${style.borderOpacity}%)`;
  const shadow = `0 3px 9px color-mix(in srgb, var(--shadow-diagram-color) ${style.fillOpacity}%, transparent)`;
  const frameShadow = [
    capabilities.border ? `inset 0 0 0 ${style.borderWidth}px ${border}` : "",
    capabilities.fill ? shadow : "",
  ].filter(Boolean).join(", ");
  const vertical = { top: "start", center: "center", bottom: "end" }[style.verticalAlign];
  useEffect(() => { updateNodeInternals(id); }, [id, rotation, updateNodeInternals]);
  return (
    <div className="diagram-node-controls" style={controlStyle(zoom)}>
      <div className="diagram-card-frame" data-plain-text={plainText || undefined} style={{ transform: `rotate(${rotation ?? 0}deg)` }}>
        {!box && <svg className="diagram-shape-outline" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          <polygon points={outlinePoints(shape.outline, node.size)} fill={capabilities.fill ? fill : "none"}
            stroke={capabilities.border ? border : "none"} strokeWidth={capabilities.border ? style.borderWidth : 0}
            strokeLinejoin="round" />
          {capabilities.border && shape.details.map((line, index) => (
            <polyline key={index} points={outlinePoints(line, node.size)} fill="none"
              stroke={border} strokeWidth={style.borderWidth} strokeLinejoin="round" />
          ))}
        </svg>}
        <div className="diagram-shape-text" style={{
          backgroundColor: box && capabilities.fill ? fill : undefined,
          boxShadow: box && frameShadow ? frameShadow : undefined,
          clipPath: box ? undefined : `polygon(${shape.outline.map(({ x, y }) => `${x * 100}% ${y * 100}%`).join(",")})`,
          color: style.textColor,
          fontSize: style.fontSize,
          textAlign: style.horizontalAlign,
          alignItems: vertical,
        }} title={node.data.label}>
          <CardText key={editing ? "edit" : "view"} label={node.data.label} editing={editing}
            ariaLabel={plainText ? `${shape.name} content` : "Card content"}
            onCommit={(label) => finishEditing(id, label)} />
        </div>
        {selected && !editing && <SelectionOverlay node={node} lifecycle={lifecycle} onGeometry={onGeometry} />}
      </div>
      <ConnectionHandles node={node} zoom={zoom} enabled={isConnectable && !editing} target={target} controller={connector} />
    </div>
  );
});

const DiagramPath = memo(function DiagramPath({ id, data, selected }: EdgeProps<FlowEdge>) {
  return data ? <ConnectionPath id={id} geometry={data} selected={selected} interactive /> : null;
});

function EndpointAnchor() {
  return <Handle id="anchor" type="source" position={Position.Right} isConnectable={false} />;
}

export const nodeTypes = { shape: Shape, endpointAnchor: EndpointAnchor };
export const edgeTypes = { diagram: DiagramPath };
