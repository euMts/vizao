import { containerHeader, isContainer, isEffectivelyHidden } from "../domain/membership";
import type { DiagramEdge, DiagramNode } from "../domain/schema";
import { nodeList, touchesHiddenCard } from "./connection-slots";
import { ENDPOINT_CLEARANCE } from "./endpoint-detours";
import { nodeCollision } from "./node-collision";
import { EPSILON, expandBounds, getNodeBounds, intersectSegments, type Segment } from "./primitives";

// Logical canvas units, independent of zoom. Only a shared terminal can qualify.
export const sharedStubLimit = 21;
// Minimum gap, in canvas units, between parallel runs of different connections.
// Closer runs read as one line, so they are reported for placement recovery.
export const parallelConnectionSpacing = 12;
const laneSpacings = [16, parallelConnectionSpacing];
const laneShifts = [0, -0.5, 0.5, -1, 1, -1.5, 1.5, -2, 2, -3, 3, -4, 4];
// Dense bundles keep their current order instead of searching for one.
const orderedLaneLimit = 12;

type Axis = "x" | "y";
type Route = { id: string; segments: Segment[]; movable: boolean };
type Track = { route: Route; index: number; across: number; from: number; to: number; movable: boolean };
type Obstacle = { bounds: ReturnType<typeof getNodeBounds>; collision: ReturnType<typeof nodeCollision> };

export function hasLanes(edge: DiagramEdge) {
  return edge.route.kind === "orthogonal" && edge.route.mode === "auto" && !edge.branch;
}

function trackOf(route: Route, index: number, across: Axis): Track | undefined {
  const { start, end } = route.segments[index];
  const along = across === "x" ? "y" : "x";
  if (Math.abs(start[across] - end[across]) > EPSILON || Math.abs(start[along] - end[along]) <= EPSILON) return;
  return {
    route, index, across: start[across], from: Math.min(start[along], end[along]), to: Math.max(start[along], end[along]),
    movable: route.movable && index > 0 && index < route.segments.length - 1,
  };
}

function conflict(a: Track, b: Track) {
  if (a.route === b.route) return false;
  const distance = Math.abs(a.across - b.across);
  if (distance >= parallelConnectionSpacing - EPSILON) return false;
  const length = Math.min(a.to, b.to) - Math.max(a.from, b.from);
  return distance <= EPSILON ? length >= -EPSILON : length > sharedStubLimit;
}

/** The moved run with its two neighbors, or undefined when a neighbor would vanish or turn back. */
function shifted({ route, index }: Track, axis: Axis, across: number): Segment[] | undefined {
  const [before, run, after] = route.segments.slice(index - 1, index + 2);
  const moved = [
    { start: before.start, end: { ...before.end, [axis]: across } },
    { start: { ...run.start, [axis]: across }, end: { ...run.end, [axis]: across } },
    { start: { ...after.start, [axis]: across }, end: after.end },
  ];
  for (const [previous, next, terminal] of [
    [before, moved[0], index === 1], [after, moved[2], index === route.segments.length - 2],
  ] as const) {
    const old = previous.end[axis] - previous.start[axis];
    const length = (next.end[axis] - next.start[axis]) * Math.sign(old);
    if (length < (terminal ? Math.min(Math.abs(old), ENDPOINT_CLEARANCE) : 1) - EPSILON) return;
  }
  return moved;
}

function crossings(a: readonly Segment[], b: readonly Segment[]) {
  let count = 0;
  for (const first of a) for (const second of b) if (intersectSegments(first, second)) count += 1;
  return count;
}

/** Moving a run may not bring it into a card or into clearance it respected before. */
function staysClear(track: Track, moved: readonly Segment[], obstacles: readonly Obstacle[]) {
  return obstacles.every(({ bounds, collision }) => moved.every((segment, offset) => {
    if (Math.max(segment.start.x, segment.end.x) < bounds.left || Math.min(segment.start.x, segment.end.x) > bounds.right ||
        Math.max(segment.start.y, segment.end.y) < bounds.top || Math.min(segment.start.y, segment.end.y) > bounds.bottom ||
        !collision.nearby(segment).length) return true;
    const original = track.route.segments[track.index - 1 + offset];
    return collision.nearby(original).length > 0 && (!collision.interior(segment).length || collision.interior(original).length > 0);
  }));
}

/** Left-to-right order of the runs that crosses the fewest of their own neighbors. */
function laneOrder(tracks: readonly Track[], axis: Axis) {
  const current = [...tracks].sort((a, b) => a.across - b.across || (a.route.id < b.route.id ? -1 : 1) || a.index - b.index);
  if (current.length > orderedLaneLimit) return current;
  const cost = (left: Track, right: Track) => {
    const center = (left.across + right.across) / 2;
    const a = shifted(left, axis, center - parallelConnectionSpacing / 2);
    const b = shifted(right, axis, center + parallelConnectionSpacing / 2);
    return a && b ? crossings(a, b) : 4;
  };
  const order: Track[] = [];
  for (const track of current) {
    let best = order.length;
    let score = Infinity;
    for (let position = order.length; position >= 0; position--) {
      const total = order.reduce((sum, other, index) => sum + (index < position ? cost(other, track) : cost(track, other)), 0);
      if (total < score) {
        best = position;
        score = total;
      }
    }
    order.splice(best, 0, track);
  }
  return order;
}

function bundles(tracks: readonly Track[]) {
  const sorted = [...tracks].sort((a, b) => a.across - b.across);
  const parent = new Map(sorted.map((track) => [track, track]));
  const root = (track: Track): Track => {
    let current = track;
    while (parent.get(current) !== current) current = parent.get(current)!;
    parent.set(track, current);
    return current;
  };
  const crowded = new Set<Track>();
  sorted.forEach((track, index) => {
    for (let next = index + 1; next < sorted.length && sorted[next].across - track.across < parallelConnectionSpacing; next++) {
      const other = sorted[next];
      if ((!track.movable && !other.movable) || !conflict(track, other)) continue;
      if (track.movable) crowded.add(track);
      if (other.movable) crowded.add(other);
      // A fixed run does not join the bundles on its two sides.
      if (track.movable && other.movable) parent.set(root(track), root(other));
    }
  });
  const groups = new Map<Track, Track[]>();
  for (const track of sorted) if (crowded.has(track)) groups.set(root(track), [...(groups.get(root(track)) ?? []), track]);
  return [...groups.values()];
}

function separate(bundle: readonly Track[], tracks: readonly Track[], axis: Axis, obstacles: readonly Obstacle[]) {
  const order = laneOrder(bundle, axis);
  const members = new Set(bundle);
  const reach = laneSpacings[0] * (order.length / 2 + 5);
  const low = Math.min(...order.map(({ across }) => across)) - reach;
  const high = Math.max(...order.map(({ across }) => across)) + reach;
  const from = Math.min(...order.map((track) => track.from));
  const to = Math.max(...order.map((track) => track.to));
  const others = tracks.filter((track) => track.across > low && track.across < high && track.to >= from - EPSILON &&
    track.from <= to + EPSILON && !members.has(track));
  // Everything a candidate moves lies between the bundle, its neighbors and the farthest lane.
  const touched = order.flatMap(({ route, index }) => route.segments.slice(index - 1, index + 2).flatMap(({ start, end }) => [start[axis], end[axis]]));
  const near = Math.min(low, ...touched);
  const far = Math.max(high, ...touched);
  const nearby = obstacles.filter(({ bounds }) => axis === "x"
    ? bounds.right >= near && bounds.left <= far && bounds.bottom >= from && bounds.top <= to
    : bounds.bottom >= near && bounds.top <= far && bounds.right >= from && bounds.left <= to);
  const clashes = (lanes: readonly Track[]) => lanes.reduce((sum, lane, index) =>
    sum + others.filter((other) => conflict(lane, other)).length +
    lanes.slice(index + 1).filter((other) => conflict(lane, other)).length, 0);
  const center = order.reduce((sum, { across }) => sum + across, 0) / order.length;
  let best: number[] | undefined;
  let score = clashes(order);
  for (const spacing of laneSpacings) {
    for (const shift of laneShifts) {
      const lanes = order.map((track, index) => ({ ...track, across: center + (index - (order.length - 1) / 2 + shift) * spacing }));
      const total = clashes(lanes);
      if (total >= score) continue;
      if (!order.every((track, index) => {
        const segments = shifted(track, axis, lanes[index].across);
        return segments && staysClear(track, segments, nearby);
      })) continue;
      best = lanes.map(({ across }) => across);
      score = total;
      if (!score) break;
    }
    if (!score) break;
  }
  best?.forEach((across, index) => {
    const { route, index: position } = order[index];
    // Two runs of one route can share the segment between them, so shift the live path.
    const segments = shifted(order[index], axis, across);
    if (segments) route.segments.splice(position - 1, 3, ...segments);
  });
  return Boolean(best);
}

/**
 * Separates the intermediate runs of automatic orthogonal routes that coincide or
 * run too close, in equal steps around their original position. Terminals, manual
 * routes, straight lines and curves stay fixed and count as occupied space.
 */
export function separateRoutes(
  base: ReadonlyMap<string, Segment[]>, edges: ReadonlyMap<string, DiagramEdge>, nodes: ReadonlyMap<string, DiagramNode>,
): Map<string, Segment[]> {
  const routes = [...base].flatMap(([id, segments]): Route[] => {
    const edge = edges.get(id);
    return edge && !touchesHiddenCard(edge, nodes) ? [{ id, segments: [...segments], movable: hasLanes(edge) }] : [];
  });
  let obstacles: Obstacle[] | undefined;
  for (let round = 0; round < 2; round++) {
    let changed = false;
    for (const axis of ["x", "y"] as const) {
      // Moving a run along one axis only changes the extent of its perpendicular neighbors,
      // so the tracks of this axis stay valid apart from the ones moved here.
      let tracks = routes.flatMap((route) => route.segments.flatMap((_, index) => trackOf(route, index, axis) ?? []));
      for (const bundle of bundles(tracks)) {
        obstacles ??= nodeList(nodes).filter((node) => !isEffectivelyHidden(nodeList(nodes), node.id)).map((node) => {
          const shape = isContainer(node) ? containerHeader(node) : node;
          return { bounds: expandBounds(getNodeBounds(shape), ENDPOINT_CLEARANCE), collision: nodeCollision(shape, ENDPOINT_CLEARANCE - EPSILON) };
        });
        if (!separate(bundle, tracks, axis, obstacles)) continue;
        changed = true;
        const members = new Set(bundle);
        tracks = tracks.map((track) => members.has(track) ? trackOf(track.route, track.index, axis) ?? track : track);
      }
    }
    if (!changed) break;
  }
  const result = new Map(base);
  for (const { id, segments } of routes) result.set(id, segments);
  return result;
}
