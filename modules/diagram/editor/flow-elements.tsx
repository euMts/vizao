import { memo, useEffect, useRef } from "react";
import { Handle, Position, useUpdateNodeInternals, useViewportStore, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import { inputLimits } from "../../../lib/input-limits";
import { DEFAULT_RECTANGLE_FILL, type DiagramNode } from "../domain/schema";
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
  targetPort?: string;
}, "rectangle">;
export type FreeAnchorNode = Node<Record<string, never>, "freeAnchor">;
export type FlowNode = CardNode | FreeAnchorNode;
export type FlowEdge = Edge<ReturnType<typeof edgeGeometry>, "diagram">;

const Rectangle = memo(function Rectangle({ data: { node, editing, finishEditing, onGeometry, lifecycle, connector, targetPort }, selected, isConnectable }: NodeProps<CardNode>) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const updateNodeInternals = useUpdateNodeInternals();
  const input = useRef<HTMLInputElement>(null);
  const { id, rotation } = node;
  useEffect(() => { updateNodeInternals(id); }, [id, rotation, updateNodeInternals]);
  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);
  return (
    <div className="diagram-node-controls" style={controlStyle(zoom)}>
      <div className="diagram-card-frame" style={{ transform: `rotate(${rotation ?? 0}deg)` }}>
        <div className="diagram-rectangle" style={{ backgroundColor: node.style.fill ?? DEFAULT_RECTANGLE_FILL }} title={node.data.label}>
          {editing ? (
            <input className="diagram-card-input nodrag nopan" aria-label="Card content"
              defaultValue={node.data.label} maxLength={inputLimits.cardTitle.maxLength}
              ref={input}
              onBlur={(event) => finishEditing(id, event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.stopPropagation();
                event.currentTarget.closest<HTMLElement>(".react-flow__node")?.focus();
              }}
            />
          ) : <span>{node.data.label || "Rectangle"}</span>}
        </div>
        {selected && !editing && <SelectionOverlay node={node} lifecycle={lifecycle} onGeometry={onGeometry} />}
      </div>
      <ConnectionHandles node={node} zoom={zoom} enabled={isConnectable && !editing} targetPort={targetPort} controller={connector} />
    </div>
  );
});

const DiagramPath = memo(function DiagramPath({ id, data, selected }: EdgeProps<FlowEdge>) {
  return data ? <ConnectionPath id={id} geometry={data} selected={selected} interactive /> : null;
});

function FreeAnchor() {
  return <Handle id="free" type="source" position={Position.Right} isConnectable={false} />;
}

export const nodeTypes = { rectangle: Rectangle, freeAnchor: FreeAnchor };
export const edgeTypes = { diagram: DiagramPath };
