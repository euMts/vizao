import type { DiagramNode, Point } from "../domain/schema";
import {
  distanceBetweenPoints, distanceToSegment, EPSILON, expandBounds, getNodeCenter, getNodeCorners,
  getUnrotatedBounds, intersectSegments, rotateAround, segmentInBounds, terminalSegments,
} from "./primitives";

export const ENDPOINT_CLEARANCE = 12;
type Terminal = { point: Point; normal?: Point };

export function simplifyRoute(points: Point[]): Point[] {
  const path: Point[] = [];
  function append(point: Point) {
    const end = path.at(-1);
    if (end && distanceBetweenPoints(end, point) <= EPSILON) return;
    const start = path.at(-2);
    if (start && end && distanceToSegment(end, { start, end: point }) <= EPSILON) path.pop();
    path.push(point);
  }

  for (const end of points) {
    const start = path.at(-1);
    if (start && distanceBetweenPoints(start, end) > EPSILON) {
      // Cut a return at the first segment it rejoins, including a reversal on the last segment.
      for (let index = 1; index < path.length; index++) {
        const previous = { start: path[index - 1], end: path[index] };
        const hit = intersectSegments(previous, { start, end });
        if (!hit || (hit.kind === "touch" && index === path.length - 1)) continue;
        let join = hit.kind === "overlap" ? hit.segment.start : hit.point;
        if (hit.kind === "overlap" && distanceBetweenPoints(end, hit.segment.end) < distanceBetweenPoints(end, join)) {
          join = hit.segment.end;
        }
        path.length = index;
        append({ x: start.x === end.x ? end.x : join.x, y: start.y === end.y ? end.y : join.y });
        break;
      }
    }
    append(end);
  }
  return path;
}

function guardFor(node: DiagramNode) {
  const center = getNodeCenter(node);
  const bounds = getUnrotatedBounds(node);
  return {
    interior: expandBounds(bounds, -EPSILON),
    clearance: expandBounds(bounds, ENDPOINT_CLEARANCE - EPSILON),
    corners: getNodeCorners(node, ENDPOINT_CLEARANCE),
    toLocal: (point: Point) => rotateAround(point, center, -(node.rotation ?? 0)),
  };
}

type Guard = ReturnType<typeof guardFor>;

function withinClearance(point: Point, guard: Guard) {
  const local = guard.toLocal(point);
  return segmentInBounds({ start: local, end: local }, guard.clearance) !== undefined;
}

function clearsPort(start: Point, end: Point, leaving?: Terminal, arriving?: Terminal) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  return (!leaving?.normal || dx * leaving.normal.x + dy * leaving.normal.y > EPSILON) &&
    (!arriving?.normal || dx * arriving.normal.x + dy * arriving.normal.y < -EPSILON);
}

function canTravel(start: Point, end: Point, guards: Guard[], leaving?: Terminal, arriving?: Terminal) {
  if (!clearsPort(start, end, leaving, arriving)) return false;
  for (const guard of guards) {
    const segment = { start: guard.toLocal(start), end: guard.toLocal(end) };
    if (segmentInBounds(segment, guard.interior)) return false;
    const interval = segmentInBounds(segment, guard.clearance);
    if (interval && !(leaving && interval[0] === 0) && !(arriving && interval[1] === 1)) return false;
  }
  return true;
}

function awayFromInterior(point: Point, guards: Guard[]) {
  return guards.every((guard) => {
    const local = guard.toLocal(point);
    return !segmentInBounds({ start: local, end: local }, guard.interior);
  });
}

function routeIsClear(route: Point[], from: Terminal, to: Terminal, guards: Guard[]) {
  const segments = route.slice(1).map((end, index) => ({ start: route[index], end }));
  const first = segments[0];
  const last = segments.at(-1);
  if (!first || !last) return awayFromInterior(from.point, guards) && awayFromInterior(to.point, guards);
  if (!clearsPort(first.start, first.end, from) || !clearsPort(last.start, last.end, undefined, to)) return false;
  return guards.every((guard) => {
    const local = segments.map(({ start, end }) => ({ start: guard.toLocal(start), end: guard.toLocal(end) }));
    const departure = terminalSegments(local, guard.clearance, false);
    const approach = terminalSegments(local, guard.clearance, true);
    return local.every((segment) => !segmentInBounds(segment, guard.interior) &&
      (departure.has(segment) || approach.has(segment) || !segmentInBounds(segment, guard.clearance)));
  });
}

function shortestDetour(from: Terminal, to: Terminal, guards: Guard[], orthogonal: boolean): Point[] | undefined {
  if (distanceBetweenPoints(from.point, to.point) <= EPSILON) {
    return awayFromInterior(from.point, guards) ? [from.point] : undefined;
  }
  if ((!orthogonal || from.point.x === to.point.x || from.point.y === to.point.y) &&
      canTravel(from.point, to.point, guards, from, to)) return [from.point, to.point];

  const corners = guards.flatMap((guard) => guard.corners);
  const seeds = [from.point, to.point, ...corners];
  const xs = new Set(seeds.map(({ x }) => x));
  const ys = [...new Set(seeds.map(({ y }) => y))];
  // The corner coordinates form the candidate rows and columns for orthogonal detours.
  const candidates = orthogonal ? [...xs].flatMap((x) => ys.map((y) => ({ x, y }))) : corners;
  const vertices = [from.point, to.point];
  const seen = new Set(vertices.map(({ x, y }) => `${x},${y}`));
  for (const point of candidates) {
    const key = `${point.x},${point.y}`;
    if (seen.has(key) || guards.some((guard) => withinClearance(point, guard))) continue;
    seen.add(key);
    vertices.push(point);
  }

  const cost = vertices.map(() => Infinity);
  const hops = vertices.map(() => Infinity);
  const previous = vertices.map(() => -1);
  const visited = new Set<number>();
  cost[0] = 0;
  hops[0] = 0;
  while (visited.size < vertices.length) {
    let next = -1;
    for (const index of vertices.keys()) {
      if (visited.has(index) || !Number.isFinite(cost[index])) continue;
      if (next === -1 || cost[index] < cost[next] - EPSILON ||
          (Math.abs(cost[index] - cost[next]) <= EPSILON && hops[index] < hops[next])) next = index;
    }
    if (next === -1) return;
    if (next === 1) {
      const path: Point[] = [];
      for (let index = next; index !== -1; index = previous[index]) path.push(vertices[index]);
      return path.reverse();
    }
    visited.add(next);

    const start = vertices[next];
    for (const [index, end] of vertices.entries()) {
      if (visited.has(index) || (orthogonal && start.x !== end.x && start.y !== end.y)) continue;
      const distance = cost[next] + distanceBetweenPoints(start, end);
      const steps = hops[next] + 1;
      if (distance > cost[index] + EPSILON ||
          (Math.abs(distance - cost[index]) <= EPSILON && steps >= hops[index])) continue;
      if (!canTravel(start, end, guards, next === 0 ? from : undefined, index === 1 ? to : undefined)) continue;
      cost[index] = distance;
      hops[index] = steps;
      previous[index] = next;
    }
  }
}

export function protectEndpointRoute(
  route: Point[],
  from: Terminal,
  to: Terminal,
  nodes: DiagramNode[],
  orthogonal: boolean,
  waypoints: Point[],
  additionalNodes: readonly DiagramNode[] = [],
  preferShortest = false,
): Point[] | undefined {
  const guards = nodes.map(guardFor);
  const remaining = additionalNodes.map(guardFor);
  let resolved = route;
  let search = preferShortest;
  // Grow the search grid only with obstacles that block the current path.
  for (;;) {
    if (search || !routeIsClear(resolved, from, to, guards)) {
      if (!awayFromInterior(from.point, guards) || !awayFromInterior(to.point, guards)) return;
      const pins: Terminal[] = [from, ...waypoints
        .filter((point) => !guards.some((guard) => withinClearance(point, guard)))
        .map((point) => ({ point })), to];
      const detour: Point[] = [from.point];
      let previous = from;
      for (let index = 1; index < pins.length; index++) {
        const pin = pins[index];
        const span = shortestDetour(previous, pin, guards, orthogonal);
        if (!span) continue;
        for (const point of span.slice(1)) detour.push(point);
        previous = pin;
      }
      resolved = simplifyRoute(detour);
      if (previous !== to || !routeIsClear(resolved, from, to, guards)) {
        const direct = shortestDetour(from, to, guards, orthogonal);
        if (!direct) return;
        resolved = simplifyRoute(direct);
        if (!routeIsClear(resolved, from, to, guards)) return;
      }
    }
    const blockers = remaining.filter((guard) => !routeIsClear(resolved, from, to, [guard]));
    if (!blockers.length) return resolved;
    for (const guard of blockers) guards.push(guard);
    const active = new Set(blockers);
    for (let index = remaining.length - 1; index >= 0; index--) {
      if (active.has(remaining[index])) remaining.splice(index, 1);
    }
    search = true;
  }
}
