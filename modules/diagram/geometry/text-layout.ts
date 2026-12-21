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
// 3px label inline padding and a 4px gap between the icon and its label.
const iconCardPadding = 2;
const iconLabelInlinePadding = 3;
const iconLabelGap = 4;

/**
 * Icon edge in canvas units. It follows the card width, so cards that only grew taller
 * for a long label keep the same icon as their neighbours.
 */
export function iconSize({ width, height }: Size) {
  return Math.max(0, Math.min(width * 0.3, height - 2 * iconCardPadding));
}

/**
 * An icon card whose label has more than one line becomes a detail card: a small icon in
 * the top-left corner and the label beside it, with its first line as the title.
 */
export function iconCardLayout(label: string): "stacked" | "detail" {
  return /\r|\n/.test(label.trim()) ? "detail" : "stacked";
}

/**
 * Fill and border a card paints. Detail icon cards draw a frame so their text reads as a
 * card; stacked icon cards keep the bare icon.
 */
export function cardPaintCapabilities(type: DiagramNode["type"], label: string) {
  const shape = shapes[type];
  const framed = shape.renderer === "icon" && iconCardLayout(label) === "detail";
  return { fill: shape.capabilities.fill || framed, border: shape.capabilities.border || framed };
}

// Mirrors .diagram-shape-text[data-layout="detail"] in editor/card-artwork.css.
const detailCardPadding = 8;
const detailIconGap = 8;

/** Corner icon edge of a detail card, in canvas units: it follows the font size, not the card. */
export function detailIconSize(fontSize: number) {
  return Math.round(fontSize * 2.2);
}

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
  if (iconCardLayout(node.data.label) === "detail") return fitDetailLabel(node, measure);
  const wrapWidth = Math.max(1, node.size.width - 2 * (iconCardPadding + iconLabelInlinePadding));
  const label = measure(node.data.label, textFontSize(node), wrapWidth);
  const height = textDimension(iconSize(node.size) + iconLabelGap + label.height + 2 * iconCardPadding);
  if (height <= node.size.height) return node;
  return {
    ...node,
    size: { ...node.size, height },
    position: { ...node.position, y: moveAxis(node.position.y, node.size.height, height, 0) },
  };
}

// Widest a detail card grows by itself so a long word (a path, a route) stays whole.
// Past it, the word wraps inside the card.
const detailCardMaxAutoWidth = 480;

/**
 * Grows a detail card until its label fits: first wider, centered, so no word is split
 * (up to detailCardMaxAutoWidth), then taller. Only grows, never shrinks a saved card.
 */
function fitDetailLabel(node: DiagramNode, measure: TextMeasure): DiagramNode {
  const fontSize = textFontSize(node);
  const icon = detailIconSize(fontSize);
  const chrome = 2 * (detailCardPadding + iconLabelInlinePadding) + icon + detailIconGap;
  const longestWord = Math.max(0, ...node.data.label.split(/\s+/).filter(Boolean)
    .map((word) => measure(word, fontSize).width));
  const width = Math.max(node.size.width, Math.min(detailCardMaxAutoWidth, Math.ceil(longestWord + chrome)));
  const label = measure(node.data.label, fontSize, Math.max(1, width - chrome));
  const height = Math.max(node.size.height, textDimension(Math.max(icon, label.height) + 2 * detailCardPadding));
  if (width === node.size.width && height === node.size.height) return node;
  return {
    ...node,
    size: { width, height },
    position: {
      x: moveAxis(node.position.x, node.size.width, width, 0),
      y: moveAxis(node.position.y, node.size.height, height, 0),
    },
  };
}

// Mirrors .diagram-shape-text in editor/card-artwork.css: 1px + min(3%, 7px) padding
// around the card and 3px inline padding on the label.
const shapeLabelInlinePadding = 3;
const shapeLabelGrowth = 1.1;
const shapeLabelMaxScale = 4;

function shapeLabelRoom(node: DiagramNode, size: Size) {
  const inset = shapes[node.type].textInset;
  const padding = 1 + Math.min(size.width * 0.03, 7);
  return {
    width: size.width * (1 - inset.left - inset.right) - 2 * (padding + shapeLabelInlinePadding),
    height: size.height * (1 - inset.top - inset.bottom) - 2 * padding,
  };
}

/**
 * Grows a geometric card, keeping its proportions and center, until its whole label fits
 * inside the outline's text area without splitting words. Only grows, so saved cards and
 * short labels keep their size. Used where tools write labels without a person sizing the card.
 */
export function fitShapeLabel(node: DiagramNode, measure: TextMeasure = conservativeTextBox): DiagramNode {
  const shape = shapes[node.type];
  if (shape.renderer !== "geometric" || shape.capabilities.contentSizing || shape.capabilities.container ||
      isBlankText(node.data.label)) return node;
  const fontSize = textFontSize(node);
  const words = node.data.label.split(/\s+/).filter(Boolean);
  const widest = Math.max(...words.map((word) => measure(word, fontSize).width));
  const fits = (size: Size) => {
    const room = shapeLabelRoom(node, size);
    return room.width >= widest && measure(node.data.label, fontSize, Math.max(1, room.width)).height <= room.height;
  };
  let size = node.size;
  for (let scale = 1; !fits(size); ) {
    scale *= shapeLabelGrowth;
    if (scale > shapeLabelMaxScale || size.width * shapeLabelGrowth > inputLimits.dimension.max) break;
    size = { width: Math.ceil(node.size.width * scale), height: Math.ceil(node.size.height * scale) };
  }
  if (size === node.size) return node;
  return {
    ...node,
    size,
    position: {
      x: moveAxis(node.position.x, node.size.width, size.width, 0),
      y: moveAxis(node.position.y, node.size.height, size.height, 0),
    },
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
