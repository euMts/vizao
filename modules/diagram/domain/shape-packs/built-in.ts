import { box, defaultShapeStyle, shape, textCapabilities, textInsets, type OutlinePoint } from "../shape-definition";

const polygon = (...pairs: [number, number][]) => pairs.map(([x, y]) => ({ x, y }));
// Normalize computed coordinates before scaling so Node and browser SVGs serialize identically.
const sampledPoint = (x: number, y: number): OutlinePoint => ({ x: Number(x.toFixed(10)), y: Number(y.toFixed(10)) });
const rounded = (radiusX: number, radiusY: number, samples = 12) =>
  Array.from({ length: samples * 4 }, (_, index) => {
    const corner = Math.floor(index / samples);
    const angle = (corner - 1 + (index % samples) / (samples - 1)) * Math.PI / 2;
    return sampledPoint(
      (corner < 2 ? 1 - radiusX : radiusX) + Math.cos(angle) * radiusX,
      (corner === 0 || corner === 3 ? radiusY : 1 - radiusY) + Math.sin(angle) * radiusY,
    );
  }).filter((point, index, points) => {
    const previous = points[(index + points.length - 1) % points.length];
    return Math.hypot(point.x - previous.x, point.y - previous.y) > 1e-12;
  });

function radial(count: number, inner = 1) {
  const points = Array.from({ length: count }, (_, index) => {
    const angle = 2 * Math.PI * index / count - Math.PI / 2;
    const radius = index % 2 ? inner : 1;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  const minX = Math.min(...points.map(({ x }) => x));
  const minY = Math.min(...points.map(({ y }) => y));
  const width = Math.max(...points.map(({ x }) => x)) - minX;
  const height = Math.max(...points.map(({ y }) => y)) - minY;
  return points.map(({ x, y }) => sampledPoint((x - minX) / width, (y - minY) / height));
}

const ellipse = radial(128);
const diamond = polygon([.5, 0], [1, .5], [.5, 1], [0, .5]);
const arrow = polygon([0, .3], [.58, .3], [.58, 0], [1, .5], [.58, 1], [.58, .7], [0, .7]);

function cloudOutline() {
  const lobes = [
    { x: 78, y: 28, r: 28 }, { x: 114, y: 34, r: 24 }, { x: 138, y: 56, r: 20 }, { x: 114, y: 76, r: 22 },
    { x: 78, y: 80, r: 24 }, { x: 42, y: 76, r: 22 }, { x: 18, y: 56, r: 20 }, { x: 42, y: 34, r: 24 },
  ];
  const center = {
    x: lobes.reduce((sum, lobe) => sum + lobe.x, 0) / lobes.length,
    y: lobes.reduce((sum, lobe) => sum + lobe.y, 0) / lobes.length,
  };
  const meet = (a: (typeof lobes)[number], b: (typeof lobes)[number]) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    const reach = (a.r * a.r - b.r * b.r + distance * distance) / (2 * distance);
    const offset = Math.sqrt(Math.max(0, a.r * a.r - reach * reach));
    const px = a.x + reach * dx / distance;
    const py = a.y + reach * dy / distance;
    const candidates = [
      { x: px - dy * offset / distance, y: py + dx * offset / distance },
      { x: px + dy * offset / distance, y: py - dx * offset / distance },
    ];
    return candidates.reduce((outer, point) =>
      Math.hypot(point.x - center.x, point.y - center.y) > Math.hypot(outer.x - center.x, outer.y - center.y) ? point : outer);
  };
  const samples = 12;
  const bridge = 5;
  const arcs = lobes.map((lobe, index) => {
    const from = meet(lobes[(index + lobes.length - 1) % lobes.length], lobe);
    const to = meet(lobe, lobes[(index + 1) % lobes.length]);
    const start = Math.atan2(from.y - lobe.y, from.x - lobe.x);
    const end = Math.atan2(to.y - lobe.y, to.x - lobe.x);
    const clockwise = ((end - start) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) || Math.PI * 2;
    const sweeps = [clockwise, clockwise - Math.PI * 2];
    const midpoint = (delta: number) => ({
      x: lobe.x + Math.cos(start + delta / 2) * lobe.r,
      y: lobe.y + Math.sin(start + delta / 2) * lobe.r,
    });
    const sweep = sweeps.reduce((best, delta) =>
      Math.hypot(midpoint(delta).x - center.x, midpoint(delta).y - center.y)
        > Math.hypot(midpoint(best).x - center.x, midpoint(best).y - center.y) ? delta : best);
    const inset = Math.min(0.3, Math.abs(sweep) * 0.28);
    const sign = sweep < 0 ? -1 : 1;
    const arcStart = start + sign * inset;
    const arcEnd = start + sweep - sign * inset;
    return Array.from({ length: samples }, (_, step) => {
      const angle = arcStart + (arcEnd - arcStart) * step / (samples - 1);
      return { x: lobe.x + Math.cos(angle) * lobe.r, y: lobe.y + Math.sin(angle) * lobe.r };
    });
  });
  const points = arcs.flatMap((arc, index) => {
    const next = arcs[(index + 1) % arcs.length][0];
    const corner = meet(lobes[index], lobes[(index + 1) % lobes.length]);
    const from = arc[arc.length - 1];
    const fillet = Array.from({ length: bridge - 1 }, (_, step) => {
      const t = (step + 1) / bridge;
      const weight = 1 - t;
      return {
        x: weight * weight * from.x + 2 * weight * t * corner.x + t * t * next.x,
        y: weight * weight * from.y + 2 * weight * t * corner.y + t * t * next.y,
      };
    });
    return [...arc, ...fillet];
  });
  const minX = Math.min(...points.map(({ x }) => x));
  const minY = Math.min(...points.map(({ y }) => y));
  const width = Math.max(...points.map(({ x }) => x)) - minX;
  const height = Math.max(...points.map(({ y }) => y)) - minY;
  return points.map(({ x, y }) => sampledPoint((x - minX) / width, (y - minY) / height));
}

const cloud = cloudOutline();
const document = polygon([0, 0], [1, 0], [1, .85], [.86, .85], [.62, .96], [.46, 1], [.27, .98], [.1, .91], [0, .91]);
const clipped = polygon([.12, 0], [.88, 0], [1, .22], [1, .78], [.88, 1], [.12, 1], [0, .78], [0, .22]);

export const basicPack = {
  id: "basic", name: "Basic shapes",
  shapes: {
    square: shape("Square", "basic", 112, 112, box, 0),
    rectangle: shape("Rectangle", "basic", 160, 80, box, 4),
    circle: shape("Circle", "basic", 112, 112, ellipse, 1, [], { textInset: textInsets.ellipse }),
    triangle: shape("Triangle", "basic", 128, 112, polygon([.5, 0], [1, 1], [0, 1]), 2, [],
      { textInset: { top: .45, right: .25, bottom: .05, left: .25 } }),
    diamond: shape("Diamond", "basic", 124, 112, diamond, 5, [], { textInset: textInsets.diamond, branchLabels: true }),
    star: shape("Star", "basic", 128, 122, radial(10, .45), 3, [], { textInset: { top: .3, right: .3, bottom: .25, left: .3 } }),
    pentagon: shape("Pentagon", "basic", 120, 112, radial(5), 6, [], { textInset: { top: .2, right: .12, bottom: .05, left: .12 } }),
    hexagon: shape("Hexagon", "basic", 128, 110, polygon([.25, 0], [.75, 0], [1, .5], [.75, 1], [.25, 1], [0, .5]), 7, [],
      { textInset: { top: .05, right: .14, bottom: .05, left: .14 } }),
  },
};

export const flowchartPack = {
  id: "flowchart", name: "Flowcharts",
  shapes: {
    process: shape("Process", "flowchart", 160, 80, box),
    decision: shape("Decision", "flowchart", 150, 106, diamond, undefined, [], { textInset: textInsets.diamond, branchLabels: true }),
    terminator: shape("Start / end", "flowchart", 152, 66, rounded(.25, .5), undefined, [],
      { textInset: { top: .05, right: .1, bottom: .05, left: .1 } }),
    document: shape("Document", "flowchart", 140, 96, document, undefined, [], { textInset: { top: 0, right: 0, bottom: .15, left: 0 } }),
    // The slanted sides cut 16% of the width at 20% and 80% of the height, where wrapped labels sit.
    inputOutput: shape("Input / output", "flowchart", 150, 84, polygon([.2, 0], [1, 0], [.8, 1], [0, 1]), undefined, [],
      { textInset: { top: 0, right: .16, bottom: 0, left: .16 } }),
    subprocess: shape("Subprocess", "flowchart", 160, 84, box, undefined,
      [polygon([.12, 0], [.12, 1]), polygon([.88, 0], [.88, 1])]),
  },
};

export const diagramPack = {
  id: "diagram", name: "Diagrams",
  shapes: {
    database: shape("Database", "diagram", 120, 112, rounded(.5, .19), undefined,
      [Array.from({ length: 17 }, (_, i) => {
        const angle = i * Math.PI / 16;
        return sampledPoint((1 - Math.cos(angle)) / 2, .19 * (1 + Math.sin(angle)));
      })], { textInset: { top: .38, right: .04, bottom: .08, left: .04 } }),
    server: shape("Server", "diagram", 136, 88, rounded(.08, .12), undefined,
      [polygon([0, .7], [1, .7]), polygon([.8, .85], [.9, .85])]),
    cloud: shape("Cloud", "diagram", 156, 100, cloud, undefined, [], { textInset: { top: .2, right: .14, bottom: .15, left: .14 } }),
    container: shape("Container", "diagram", 172, 100, rounded(.08, .12), undefined,
      [polygon([0, .2], [1, .2])], { renderer: "container" }),
    component: shape("Component", "diagram", 144, 94, clipped),
  },
};

export const symbolPack = {
  id: "symbol", name: "Arrows and symbols",
  shapes: {
    arrowRight: shape("Right arrow", "symbol", 134, 90, arrow),
    arrowLeft: shape("Left arrow", "symbol", 134, 90, arrow.map(({ x, y }) => ({ x: 1 - x, y })).reverse()),
    arrowUp: shape("Up arrow", "symbol", 90, 134, arrow.map(({ x, y }) => ({ x: y, y: 1 - x }))),
    arrowDown: shape("Down arrow", "symbol", 90, 134, arrow.map(({ x, y }) => ({ x: 1 - y, y: x }))),
    indicator: shape("Indicator", "symbol", 62, 62,
      polygon([.3, 0], [.7, 0], [1, .3], [1, .7], [.7, 1], [.3, 1], [0, .7], [0, .3])),
  },
};

export const textPack = {
  id: "text", name: "Text", visible: false,
  shapes: {
    text: shape("Text", "text", 160, 64, box, undefined, [], {
      renderer: "text",
      capabilities: textCapabilities,
      style: {
        ...defaultShapeStyle,
        fillOpacity: 0,
        borderOpacity: 0,
        horizontalAlign: "left",
        verticalAlign: "top",
      },
    }),
  },
};
