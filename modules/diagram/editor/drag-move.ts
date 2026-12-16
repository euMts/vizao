import { expandedMovePositions, isEffectivelyHidden } from "../domain/membership";
import type { DiagramNode, Point } from "../domain/schema";
import { alignmentSnapPixels, snapTranslation, type AlignmentGuide } from "../geometry/guides";
import { getNodeBounds } from "../geometry/primitives";

export function dragRoots(nodes: readonly DiagramNode[], ids: Iterable<string>) {
  const moving = new Set(ids);
  return [...moving].filter((id) => {
    let parent = nodes.find((node) => node.id === id)?.parentId;
    while (parent) {
      if (moving.has(parent)) return false;
      parent = nodes.find((node) => node.id === parent)?.parentId;
    }
    return nodes.some((node) => node.id === id);
  });
}

export function previewMove(nodes: readonly DiagramNode[], raw: ReadonlyMap<string, Point>, zoom: number, bypass: boolean): {
  positions: Map<string, Point>;
  guides: AlignmentGuide[];
} {
  const positions = expandedMovePositions(nodes, raw);
  if (bypass || !(zoom > 0)) return { positions, guides: [] };
  const movingIds = new Set(positions.keys());
  const movingBounds = [...movingIds].flatMap((id) => {
    const node = nodes.find((item) => item.id === id);
    const position = positions.get(id);
    return node && position ? [getNodeBounds({ ...node, position })] : [];
  });
  if (!movingBounds.length) return { positions, guides: [] };
  const bounds = movingBounds.reduce((current, next) => ({
    left: Math.min(current.left, next.left),
    right: Math.max(current.right, next.right),
    top: Math.min(current.top, next.top),
    bottom: Math.max(current.bottom, next.bottom),
  }));
  const others = nodes.filter((node) => !movingIds.has(node.id) && !isEffectivelyHidden(nodes, node.id)).map(getNodeBounds);
  const snap = snapTranslation(bounds, others, alignmentSnapPixels / zoom);
  if (!snap.guides.length) return { positions, guides: [] };
  return {
    guides: snap.guides,
    positions: new Map([...positions].map(([id, point]) => [id, { x: point.x + snap.dx, y: point.y + snap.dy }])),
  };
}
