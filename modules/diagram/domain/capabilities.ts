import { shapeIds, shapes, type ShapeId } from "./shapes";

export const shapeCapabilities = Object.fromEntries(
  shapeIds.map((id) => [id, shapes[id].capabilities]),
) as Record<ShapeId, (typeof shapes)[ShapeId]["capabilities"]>;
