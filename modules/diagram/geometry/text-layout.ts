import { inputLimits } from "../../../lib/input-limits";
import type { DiagramNode, Size } from "../domain/schema";
import { shapes } from "../domain/shapes";

export const textLineHeight = 1.2;

export type LineMeasure = (text: string, fontSize: number) => number;
export type TextMeasure = (label: string, fontSize: number, maxWidth?: number) => Size;
export type AxisFix = -1 | 0 | 1;

const manualLayout = { width: "manual", height: "manual" } as const;

export function isBlankText(label: string) {
  return label.trim().length === 0;
}

export function textLayoutFor(node: DiagramNode) {
  return node.textLayout ?? manualLayout;
}

function fallbackWidth(text: string, fontSize: number) {
  let width = 0;
  for (const char of text) {
    if (char === "\t") width += fontSize * 2;
    else if (char === " ") width += fontSize * 0.33;
    else width += fontSize * 0.52;
  }
  return width;
}

export function textDimension(value: number) {
  return Math.max(inputLimits.rectangleDimension.editorMin, Math.ceil(value));
}

export function textFontSize(node: Pick<DiagramNode, "type" | "style">) {
  return node.style.fontSize ?? shapes[node.type].style.fontSize;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function wrapLine(line: string, maxWidth: number, fontSize: number, measure: LineMeasure) {
  if (line.length === 0 || measure(line, fontSize) <= maxWidth) return [line];
  const boundaries = [...graphemes.segment(line)].map(({ index }) => index);
  boundaries.push(line.length);
  const lines: string[] = [];
  let start = 0;
  while (start < boundaries.length - 1) {
    let end = start + 1;
    let breakAt = -1;
    while (end < boundaries.length && measure(line.slice(boundaries[start], boundaries[end]), fontSize) <= maxWidth) {
      if (end < boundaries.length - 1 && /\s/.test(line[boundaries[end] - 1])) breakAt = end;
      end += 1;
    }
    const fitted = end - 1;
    if (fitted <= start) {
      lines.push(line.slice(boundaries[start], boundaries[start + 1]));
      start += 1;
      continue;
    }
    if (fitted < boundaries.length - 1 && breakAt > start) {
      lines.push(line.slice(boundaries[start], boundaries[breakAt]));
      start = breakAt;
      continue;
    }
    lines.push(line.slice(boundaries[start], boundaries[fitted]));
    start = fitted;
  }
  return lines;
}

export function textBoxSize(label: string, fontSize: number, maxWidth?: number, measure: LineMeasure = fallbackWidth): Size {
  const hardLines = label.split(/\r\n?|\n/);
  let contentWidth = 0;
  let count = 0;
  for (const line of hardLines) {
    const wrapped = maxWidth === undefined ? [line] : wrapLine(line, maxWidth, fontSize, measure);
    count += wrapped.length;
    for (const part of wrapped) contentWidth = Math.max(contentWidth, measure(part, fontSize));
  }
  const natural = Math.max(contentWidth, isBlankText(label) ? fontSize * 0.5 : 0);
  return {
    width: textDimension(maxWidth === undefined ? natural : maxWidth),
    height: textDimension(Math.max(count, 1) * fontSize * textLineHeight),
  };
}

function moveAxis(origin: number, previous: number, next: number, fix: AxisFix) {
  if (fix === -1) return origin;
  if (fix === 1) return origin + previous - next;
  return origin + (previous - next) / 2;
}

const horizontalFix = { left: -1, center: 0, right: 1 } as const;
const verticalFix = { top: -1, center: 0, bottom: 1 } as const;

// Mirrors the icon card layout in editor/card-artwork.css: 2px card padding,
// 3px label inline padding and a label capped at 65% of the inner height.
const iconCardPadding = 2;
const iconLabelInlinePadding = 3;
const iconLabelShare = 0.65;

// Errs wide (capitals, digits and symbols) so estimated labels are never clipped.
function conservativeWidth(text: string, fontSize: number) {
  let width = 0;
  for (const char of text) {
    if (char === "\t") width += fontSize * 2;
    else if (char === " ") width += fontSize * 0.33;
    else if (/[\p{Lu}\p{N}@#%&MW]/u.test(char)) width += fontSize * 0.72;
    else width += fontSize * 0.6;
  }
  return width;
}

const conservativeTextBox: TextMeasure = (label, fontSize, maxWidth) =>
  textBoxSize(label, fontSize, maxWidth, conservativeWidth);

/**
 * Grows an icon card's height so its whole label fits below the icon.
 * Only grows, keeping the vertical center, so smaller labels never resize saved cards.
 */
export function fitIconLabel(node: DiagramNode, measure: TextMeasure = conservativeTextBox): DiagramNode {
  if (shapes[node.type].renderer !== "icon" || isBlankText(node.data.label)) return node;
  const wrapWidth = Math.max(1, node.size.width - 2 * (iconCardPadding + iconLabelInlinePadding));
  const label = measure(node.data.label, textFontSize(node), wrapWidth);
  const height = textDimension(label.height / iconLabelShare + 2 * iconCardPadding);
  if (height <= node.size.height) return node;
  return {
    ...node,
    size: { ...node.size, height },
    position: { ...node.position, y: moveAxis(node.position.y, node.size.height, height, 0) },
  };
}

export function reflowText(node: DiagramNode, fixed?: { x?: AxisFix; y?: AxisFix }, measure: TextMeasure = textBoxSize): DiagramNode {
  if (shapes[node.type].renderer === "icon") return fitIconLabel(node, measure === textBoxSize ? undefined : measure);
  if (!shapes[node.type].capabilities.contentSizing) return node;
  const layout = textLayoutFor(node);
  if (layout.width === "manual" && layout.height === "manual") return node;
  const fontSize = textFontSize(node);
  const align = { ...shapes[node.type].style, ...node.style };
  const fittingWidth = fixed?.x !== undefined;
  const constrainWidth = layout.width === "manual" || (!fittingWidth && fixed?.y !== undefined);
  const measured = measure(node.data.label, fontSize, constrainWidth ? node.size.width : undefined);
  const size = {
    width: layout.width === "manual" || (constrainWidth && !fittingWidth) ? node.size.width : measured.width,
    height: layout.height === "manual" ? node.size.height : measured.height,
  };
  const position = {
    x: size.width === node.size.width ? node.position.x : moveAxis(
      node.position.x, node.size.width, size.width, fixed?.x ?? horizontalFix[align.horizontalAlign],
    ),
    y: size.height === node.size.height ? node.position.y : moveAxis(
      node.position.y, node.size.height, size.height, fixed?.y ?? verticalFix[align.verticalAlign],
    ),
  };
  if (size.width === node.size.width && size.height === node.size.height &&
      position.x === node.position.x && position.y === node.position.y &&
      node.textLayout?.width === layout.width && node.textLayout?.height === layout.height) return node;
  return { ...node, size, position, textLayout: layout };
}
