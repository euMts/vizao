import { shapes, shapeSides, type OutlineLocation, type OutlinePoint, type ShapeId } from "./shapes";

type EdgePosition = { edge: number; fraction: number };
const wrap = (value: number) => ((value % 1) + 1) % 1;
const between = (start: number, end: number, ratio: number) => start + (end - start) * ratio;

function outlinePerimeter(outline: readonly OutlinePoint[]) {
  const edges = outline.map((start, index) => {
    const end = outline[(index + 1) % outline.length];
    return { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) };
  });
  const total = edges.reduce((length, edge) => length + edge.length, 0);
  let walked = 0;
  const offsets = edges.map(({ length }) => {
    const start = walked / total;
    walked += length;
    return start;
  });

  // Outer intersections of the local cardinal rays define the four magnetic anchors.
  const anchors = shapeSides.map((side) => {
    const vertical = side === "top" || side === "bottom";
    const axis = vertical ? "x" : "y";
    const along = vertical ? "y" : "x";
    const sign = side === "top" || side === "left" ? -1 : 1;
    let reach = -Infinity;
    let offset = 0;
    edges.forEach(({ start, end, length }, index) => {
      const delta = end[axis] - start[axis];
      if (!delta) return;
      const t = (.5 - start[axis]) / delta;
      if (t < 0 || t > 1) return;
      const distance = (between(start[along], end[along], t) - .5) * sign;
      if (distance <= reach) return;
      reach = distance;
      offset = offsets[index] + t * length / total;
    });
    return offset;
  });
  const endOfSide = anchors.map((start, i) => wrap(start + wrap(anchors[(i + 1) % 4] - start) / 2));

  function locate(location: OutlineLocation): EdgePosition {
    const side = shapeSides.indexOf(location.side);
    const start = endOfSide[(side + 3) % 4];
    const center = anchors[side];
    const end = endOfSide[side];
    // Bottom and left retain the legacy left-to-right and top-to-bottom offset direction.
    const t = side < 2 ? location.offset : 1 - location.offset;
    const offset = wrap(t < .5 ? start + wrap(center - start) * t * 2 : center + wrap(end - center) * (t * 2 - 1));
    const edge = offsets.findLastIndex((candidate) => candidate <= offset);
    return { edge, fraction: (offset - offsets[edge]) * total / edges[edge].length };
  }

  function location({ edge, fraction }: EdgePosition): OutlineLocation {
    const arc = wrap(offsets[edge] + fraction * edges[edge].length / total);
    const side = shapeSides.findIndex((_, index) =>
      wrap(arc - endOfSide[(index + 3) % 4]) <= wrap(endOfSide[index] - endOfSide[(index + 3) % 4]));
    const start = endOfSide[(side + 3) % 4];
    const toCenter = wrap(anchors[side] - start);
    const fromStart = wrap(arc - start);
    const t = fromStart <= toCenter ? .5 * fromStart / toCenter
      : .5 + .5 * (fromStart - toCenter) / wrap(endOfSide[side] - anchors[side]);
    return { side: shapeSides[side], offset: Math.max(0, Math.min(1, side < 2 ? t : 1 - t)) };
  }

  return { locate, location };
}

const perimeters = new Map<readonly OutlinePoint[], ReturnType<typeof outlinePerimeter>>();

export function getShapePerimeter(id: ShapeId) {
  const { outline } = shapes[id];
  let perimeter = perimeters.get(outline);
  if (!perimeter) {
    perimeter = outlinePerimeter(outline);
    perimeters.set(outline, perimeter);
  }
  return perimeter;
}

export function shapeUnitPoint(id: ShapeId, location: OutlineLocation): OutlinePoint {
  const { side, offset } = location;
  const shape = shapes[id];
  if (shape.rectangularPerimeter) {
    return { top: { x: offset, y: 0 }, right: { x: 1, y: offset }, bottom: { x: offset, y: 1 }, left: { x: 0, y: offset } }[side];
  }
  const { edge, fraction } = getShapePerimeter(id).locate(location);
  const start = shape.outline[edge];
  const end = shape.outline[(edge + 1) % shape.outline.length];
  return { x: between(start.x, end.x, fraction), y: between(start.y, end.y, fraction) };
}
