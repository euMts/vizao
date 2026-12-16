import { reorderNodes, type NodeOrderOperation } from "../domain/node-order";
import { IconButton, type IconName } from "./property-controls";
import type { EditorState } from "./store";

const actions = [
  { operation: "front", label: "Bring to front", icon: "layerFront" },
  { operation: "forward", label: "Bring forward", icon: "layerForward" },
  { operation: "backward", label: "Send backward", icon: "layerBackward" },
  { operation: "back", label: "Send to back", icon: "layerBack" },
] as const satisfies readonly { operation: NodeOrderOperation; label: string; icon: IconName }[];

export function LayerActions({ order, ids, dispatch, onAction }: {
  order: readonly string[];
  ids: readonly string[];
  dispatch: EditorState["dispatch"];
  onAction: () => void;
}) {
  const selected = new Set(ids);
  return <div className="diagram-layer-actions">
    {actions.map(({ operation, label, icon }) =>
      <IconButton key={operation} label={label} icon={icon} showLabel
        disabled={reorderNodes(order, selected, operation) === order}
        onClick={() => {
          dispatch({ type: "reorderNodes", ids, operation });
          onAction();
        }} />)}
  </div>;
}
