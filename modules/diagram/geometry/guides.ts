import type { Bounds } from "./primitives";

/** Screen pixels converted to canvas units by dividing by the current zoom. */
export const alignmentSnapPixels = 6;

export type AlignmentGuide =
  | { kind: "edge" | "center"; axis: "x" | "y"; at: number; min: number; max: number }
  | { kind: "gap"; axis: "x" | "y"; start: number; end: number; across: number; size: number };

type Span = { start: number; end: number; center: number; index: number };

function spanOf(bounds: Bounds, axis: "x" | "y", index: number): Span {
  if (axis === "x") return { start: bounds.left, end: bounds.right, center: (bounds.left + bounds.right) / 2, index };
  return { start: bounds.top, end: bounds.bottom, center: (bounds.top + bounds.bottom) / 2, index };
}

function crossRange(bounds: Bounds, axis: "x" | "y") {
  return axis === "x" ? { min: bounds.top, max: bounds.bottom } : { min: bounds.left, max: bounds.right };
}

/**
 * One snap per axis. Alignment beats equal spacing when both are within tolerance,
 * and equal distances prefer the smaller correction. Ties break toward edges, then the earlier candidate.
 */
export function snapTranslation(moving: Bounds, others: readonly Bounds[], tolerance: number) {
  const guides: AlignmentGuide[] = [];
  let dx = 0;
  let dy = 0;
  (["x", "y"] as const).forEach((axis) => {
    const result = snapAxis(moving, others, tolerance, axis);
    if (!result) return;
    if (axis === "x") dx = result.delta;
    else dy = result.delta;
    guides.push(...result.guides);
  });
  return { dx, dy, guides };
}

function snapAxis(moving: Bounds, others: readonly Bounds[], tolerance: number, axis: "x" | "y") {
  const source = spanOf(moving, axis, -1);
  const targets = others.map((bounds, index) => spanOf(bounds, axis, index));
  type Candidate = { delta: number; rank: number; index: number; guides: AlignmentGuide[] };
  const candidates: Candidate[] = [];
  const movingMarks = [source.start, source.end, source.center];
  for (const target of targets) {
    const marks = [target.start, target.end, target.center];
    movingMarks.forEach((from, fromIndex) => marks.forEach((to, toIndex) => {
      const delta = to - from;
      if (Math.abs(delta) > tolerance) return;
      const rank = (fromIndex === 2 ? 1 : 0) + (toIndex === 2 ? 1 : 0);
      const across = [crossRange(moving, axis), crossRange(others[target.index], axis)];
      candidates.push({
        delta, rank, index: target.index,
        guides: [{
          kind: fromIndex === 2 && toIndex === 2 ? "center" : "edge",
          axis,
          at: to,
          min: Math.min(...across.map(({ min }) => min)),
          max: Math.max(...across.map(({ max }) => max)),
        }],
      });
    }));
  }
  const ordered = [...targets].sort((a, b) => a.start - b.start || a.index - b.index);
  const left = [...ordered].reverse().find((item) => item.end <= source.start + tolerance);
  const right = ordered.find((item) => item.start >= source.end - tolerance);
  const size = source.end - source.start;
  if (left && right && right.start - left.end >= size - 1e-6) {
    const half = (right.start - left.end - size) / 2;
    const delta = left.end + half - source.start;
    if (Math.abs(delta) <= tolerance) {
      const across = axis === "x" ? (moving.top + moving.bottom) / 2 : (moving.left + moving.right) / 2;
      candidates.push({
        delta, rank: 2, index: left.index,
        guides: [...gapGuides(axis, left.end, left.end + half, across, half), ...gapGuides(axis, right.start - half, right.start, across, half)],
      });
    }
  }
  const gaps: number[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const gap = ordered[index].start - ordered[index - 1].end;
    if (gap > 1e-6) gaps.push(gap);
  }
  if (left) {
    for (const gap of gaps) {
      const delta = left.end + gap - source.start;
      if (Math.abs(delta) <= tolerance) {
        const across = axis === "x" ? (moving.top + moving.bottom) / 2 : (moving.left + moving.right) / 2;
        candidates.push({ delta, rank: 2, index: left.index, guides: gapGuides(axis, left.end, left.end + gap, across, gap) });
      }
    }
  }
  if (right) {
    for (const gap of gaps) {
      const delta = right.start - gap - size - source.start;
      if (Math.abs(delta) <= tolerance) {
        const across = axis === "x" ? (moving.top + moving.bottom) / 2 : (moving.left + moving.right) / 2;
        candidates.push({ delta, rank: 2, index: right.index, guides: gapGuides(axis, right.start - gap, right.start, across, gap) });
      }
    }
  }
  candidates.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || a.rank - b.rank || a.index - b.index);
  const best = candidates[0];
  return best && { delta: best.delta, guides: best.guides };
}

function gapGuides(axis: "x" | "y", start: number, end: number, across: number, size: number): AlignmentGuide[] {
  if (end - start <= 1e-6) return [];
  return [{ kind: "gap", axis, start, end, across, size }];
}
