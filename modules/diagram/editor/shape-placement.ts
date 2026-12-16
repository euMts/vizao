import type { DiagramNode } from "../domain/schema";
import type { ShapeId } from "../domain/shapes";
import type { EditorStore } from "./store";

export function commitShapePlacement(store: EditorStore, node: DiagramNode, recordPlacement: (id: ShapeId) => void) {
  const before = store.getState().diagram;
  store.getState().dispatch({ type: "addNode", node });
  const after = store.getState().diagram;
  if (before === after || !after.nodes.some(({ id }) => id === node.id)) return false;
  recordPlacement(node.type);
  return true;
}
