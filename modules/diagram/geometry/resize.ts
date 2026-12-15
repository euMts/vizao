import { inputLimits } from "../../../lib/input-limits";
import { shapeCapabilities } from "../domain/capabilities";
import type { DiagramNode, Point } from "../domain/schema";
import { getNodeCenter, rotateVector } from "./primitives";

export type ResizeDirection = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

export function resizeFromGrip(node: DiagramNode, grip: ResizeDirection, delta: Point, keepRatio: boolean) {
  const { width, height } = node.size;
  const { minSize } = shapeCapabilities[node.type];
  const rotation = node.rotation ?? 0;
  const local = rotateVector(delta, -rotation);
  const wantedWidth = width + grip.x * local.x;
  const wantedHeight = height + grip.y * local.y;
  const { max } = inputLimits.dimension;
  let nextWidth = grip.x ? Math.max(minSize.width, Math.min(max, wantedWidth)) : width;
  let nextHeight = grip.y ? Math.max(minSize.height, Math.min(max, wantedHeight)) : height;

  if (keepRatio) {
    const requested = grip.x && grip.y
      ? (wantedWidth * width + wantedHeight * height) / (width ** 2 + height ** 2)
      : grip.x ? wantedWidth / width : wantedHeight / height;
    const minScale = Math.max(minSize.width / width, minSize.height / height);
    const maxScale = max / Math.max(width, height);
    if (minScale <= maxScale) {
      const scale = Math.min(maxScale, Math.max(requested, minScale));
      nextWidth = Math.max(minSize.width, Math.min(max, width * scale));
      nextHeight = Math.max(minSize.height, Math.min(max, height * scale));
    }
  }

  const center = getNodeCenter(node);
  const shift = rotateVector({
    x: grip.x * (nextWidth - width) / 2,
    y: grip.y * (nextHeight - height) / 2,
  }, rotation);
  return {
    size: { width: nextWidth, height: nextHeight },
    position: { x: center.x + shift.x - nextWidth / 2, y: center.y + shift.y - nextHeight / 2 },
    rotation: node.rotation,
  };
}
