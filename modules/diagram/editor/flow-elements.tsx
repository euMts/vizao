import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Handle, Position, useUpdateNodeInternals, useViewportStore, ViewportPortal, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import { inputLimits } from "../../../lib/input-limits";
import type { AttachedEndpoint, DiagramNode } from "../domain/schema";
import { outlinePoints, shapes } from "../domain/shapes";
import { ShapeAsset } from "./shape-asset";
import { withFinalTextLine } from "./text-measure";
import { textLineHeight } from "../geometry/text-layout";
import { SelectionOverlay, type CardGeometry } from "./card-controls";
import type { ResizeDirection } from "../geometry/resize";
import { ConnectionHandles, ConnectionSensors, ConnectionSnap } from "./connection-controls";
import { ConnectionPath, type edgeGeometry } from "./connection-path";
import { controlMetrics, controlStyle } from "./control-metrics";
import { lockedDescendantMoveMessage } from "../domain/membership";
import type { ControlLifecycle } from "./control-session";
import { inlineEditAction } from "./inline-edit";

type CardNode = Node<{
  node: DiagramNode;
  editing: boolean;
  finishEditing: (id: string, label: string, action?: "commit" | "cancel") => void;
  onTextDraft?: (id: string, label: string) => void;
  onFitText?: (id: string, grip: ResizeDirection) => void;
  onGeometry: (id: string, change: CardGeometry | null, commit: boolean) => void;
  lifecycle: ControlLifecycle;
  connector: Parameters<typeof ConnectionHandles>[0]["controller"];
  target?: AttachedEndpoint;
  locked?: boolean;
  lockedContents?: boolean;
  dropTarget?: boolean;
}, "shape">;
export type EndpointAnchorNode = Node<Record<string, never>, "endpointAnchor">;
export type FlowNode = CardNode | EndpointAnchorNode;
export type FlowEdge = Edge<ReturnType<typeof edgeGeometry>, "diagram">;

function CardText({ label, editing, multiline, onCommit, onCancel, onDraft, ariaLabel = "Card content" }: {
  label: string;
  editing: boolean;
  multiline: boolean;
  onCommit: (label: string) => void;
  onCancel: (label: string) => void;
  onDraft?: (label: string) => void;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = useState(label);
  const input = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(label);
  const cancel = useRef(false);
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
        {withFinalTextLine(text)}
      </span>
      {editing && <textarea ref={input} className="diagram-card-input nodrag nopan" aria-label={ariaLabel}
        rows={1} value={draft} maxLength={inputLimits.cardTitle.maxLength}
        onChange={(event) => {
          const value = event.currentTarget.value;
          latest.current = value;
          setDraft(value);
          onDraft?.(value);
        }}
        onBlur={() => { if (!cancel.current) onCommit(latest.current); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const action = inlineEditAction(event.key, multiline);
          if (!action) return;
          event.preventDefault();
          event.stopPropagation();
          if (action === "cancel") {
            cancel.current = true;
            onCancel(latest.current);
            event.currentTarget.closest<HTMLElement>(".react-flow__node")?.focus({ preventScroll: true });
            return;
          }
          onCommit(latest.current);
          cancel.current = true;
          event.currentTarget.blur();
        }} />}
    </div>
  );
}

const Shape = memo(function Shape({ data: { node, editing, finishEditing, onTextDraft, onFitText, onGeometry, lifecycle, connector, target, locked, lockedContents, dropTarget }, selected, isConnectable }: NodeProps<CardNode>) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const updateNodeInternals = useUpdateNodeInternals();
  const { id, rotation } = node;
  const shape = shapes[node.type];
  const capabilities = shape.capabilities;
  const style = { ...shape.style, ...node.style };
  const { width, height } = node.size;
  const icon = shape.renderer === "icon";
  const box = shape.rectangularPerimeter && !shape.details.length;
  const contentSized = capabilities.contentSizing;
  const showOutline = selected && (!editing || !contentSized);
  const handles = isConnectable && !editing && !locked && <ConnectionHandles node={node} zoom={zoom} controller={connector} />;
  const frame = {
    "data-content-sized": contentSized || undefined,
    "data-compact-x": contentSized && width * zoom < 2 * controlMetrics.resizeHitArea || undefined,
    "data-compact-y": contentSized && height * zoom < 2 * controlMetrics.resizeHitArea || undefined,
    style: { transform: `rotate(${rotation ?? 0}deg)` },
  };
  const fill = `rgb(from ${style.fill} r g b / ${style.fillOpacity}%)`;
  const border = `rgb(from ${style.border} r g b / ${style.borderOpacity}%)`;
  const shadow = `0 3px 9px color-mix(in srgb, var(--shadow-diagram-color) ${style.fillOpacity}%, transparent)`;
  const frameShadow = [
    capabilities.border ? `inset 0 0 0 ${style.borderWidth}px ${border}` : "",
    capabilities.fill ? shadow : "",
  ].filter(Boolean).join(", ");
  const vertical = { top: "start", center: "center", bottom: "end" }[style.verticalAlign];
  useEffect(() => { updateNodeInternals(id); }, [id, rotation, width, height, updateNodeInternals]);
  return (
    <div className="diagram-node-controls" style={controlStyle(zoom)}>
      <div className="diagram-card-frame" {...frame} data-drop-target={dropTarget || undefined}>
        {!box && <svg className="diagram-shape-outline" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          <polygon points={outlinePoints(shape.outline, node.size)} fill={capabilities.fill ? fill : "none"}
            stroke={capabilities.border ? border : "none"} strokeWidth={capabilities.border ? style.borderWidth : 0}
            strokeLinejoin="round" />
          {capabilities.border && shape.details.map((line, index) => (
            <polyline key={index} points={outlinePoints(line, node.size)} fill="none"
              stroke={border} strokeWidth={style.borderWidth} strokeLinejoin="round" />
          ))}
        </svg>}
        <div className={contentSized ? "diagram-shape-text diagram-text-content" : "diagram-shape-text"} data-renderer={shape.renderer} style={{
          backgroundColor: box && capabilities.fill ? fill : undefined,
          boxShadow: box && frameShadow ? frameShadow : undefined,
          clipPath: box ? undefined : `polygon(${shape.outline.map(({ x, y }) => `${x * 100}% ${y * 100}%`).join(",")})`,
          color: style.textColor,
          fontSize: style.fontSize,
          lineHeight: contentSized ? textLineHeight : undefined,
          textAlign: style.horizontalAlign,
          alignItems: icon ? undefined : vertical,
        }} title={node.data.label}>
          {icon && shape.asset && <div className="diagram-card-icon"><ShapeAsset asset={shape.asset} /></div>}
          {(!icon || editing || node.data.label) && <CardText key={editing ? "edit" : "view"} label={node.data.label} editing={editing}
            multiline={Boolean(contentSized)}
            ariaLabel={icon ? `${shape.name} label` : contentSized ? `${shape.name} content` : "Card content"}
            onDraft={onTextDraft ? (value) => onTextDraft(id, value) : undefined}
            onCancel={(value) => finishEditing(id, onTextDraft ? value : node.data.label, "cancel")}
            onCommit={(label) => finishEditing(id, label)} />}
          {lockedContents && <p className="diagram-locked-contents">{lockedDescendantMoveMessage}</p>}
        </div>
      </div>
      <ConnectionSensors node={node} />
      {!selected && handles}
      {(showOutline || target) && <ViewportPortal>
        <div className="diagram-card-interaction" data-selected={showOutline || undefined}
          data-grouped={Boolean(node.groupId) || undefined}
          style={{ ...controlStyle(zoom), ...node.size, left: node.position.x, top: node.position.y }}
          onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
          {showOutline && <>
            <div className="diagram-card-frame" {...frame} data-drop-target={dropTarget || undefined}>
              {!editing && !locked && <SelectionOverlay node={node} lifecycle={lifecycle} onGeometry={onGeometry}
                onFit={onFitText ? (grip) => onFitText(id, grip) : undefined} />}
            </div>
            {handles}
          </>}
          {target && <ConnectionSnap node={node} target={target} />}
        </div>
      </ViewportPortal>}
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
