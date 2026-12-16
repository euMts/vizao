import { arrangeUnits, distributeNodePositions, type AlignMode } from "../geometry/arrange";
import type { DiagramNode } from "../domain/schema";
import { IconButton, type IconName } from "./property-controls";
import type { EditorState } from "./store";

const alignments = [
  ["left", "Align left", "left"],
  ["horizontal-center", "Align horizontal center", "centerHorizontal"],
  ["right", "Align right", "right"],
  ["top", "Align top", "top"],
  ["vertical-center", "Align vertical center", "centerVertical"],
  ["bottom", "Align bottom", "bottom"],
] as const satisfies readonly (readonly [AlignMode, string, IconName])[];

export function ArrangeActions({ nodes, ids, dispatch }: {
  nodes: readonly DiagramNode[];
  ids: readonly string[];
  dispatch: EditorState["dispatch"];
}) {
  const units = arrangeUnits(nodes, ids).length;
  const horizontal = distributeNodePositions(nodes, ids, "horizontal");
  const vertical = distributeNodePositions(nodes, ids, "vertical");
  const distributeLabel = (label: string, blocked: boolean) => {
    if (units < 3) return `${label}. Select at least three elements.`;
    if (blocked) return `${label}. Not enough space to distribute without overlap.`;
    return label;
  };
  return <div className="diagram-layer-actions" role="group" aria-label="Align and distribute">
    {alignments.map(([alignment, label, icon]) => (
      <IconButton key={alignment} label={units < 2 ? `${label}. Select at least two elements.` : label}
        icon={icon} showLabel disabled={units < 2}
        onClick={() => dispatch({ type: "alignNodes", ids, alignment })} />
    ))}
    <IconButton label={distributeLabel("Distribute horizontally", horizontal.blocked)} icon="distributeHorizontal" showLabel
      disabled={units < 3 || horizontal.blocked}
      onClick={() => dispatch({ type: "distributeNodes", ids, axis: "horizontal" })} />
    <IconButton label={distributeLabel("Distribute vertically", vertical.blocked)} icon="distributeVertical" showLabel
      disabled={units < 3 || vertical.blocked}
      onClick={() => dispatch({ type: "distributeNodes", ids, axis: "vertical" })} />
  </div>;
}
