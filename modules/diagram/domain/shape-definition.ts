import { inputLimits } from "../../../lib/input-limits";

export type OutlinePoint = { x: number; y: number };
export const shapeSides = ["top", "right", "bottom", "left"] as const;
type ShapeSide = (typeof shapeSides)[number];
export type OutlineLocation = { side: ShapeSide; offset: number };

export const box = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
/** Share of a container's height reserved for its title. The rest is the content area. */
export const containerTitleRatio = 0.2;
export type ShapeCapabilities = {
  fill: boolean;
  border: boolean;
  text: boolean;
  verticalTextAlignment: boolean;
  resize: boolean;
  rotate: boolean;
  connect: boolean;
  contentSizing: boolean;
  container: boolean;
  minSize: { width: number; height: number };
};
type ShapePaint = {
  fill: string;
  fillOpacity: number;
  border: string;
  borderOpacity: number;
  borderWidth: number;
  textColor: string;
  fontSize: number;
  horizontalAlign: "left" | "center" | "right";
  verticalAlign: "top" | "center" | "bottom";
};

const minSize = { width: inputLimits.rectangleDimension.editorMin, height: inputLimits.rectangleDimension.editorMin };
const capabilities: ShapeCapabilities = {
  fill: true, border: true, text: true, verticalTextAlignment: true, resize: true, rotate: true,
  connect: true, contentSizing: false, container: false, minSize,
};
export const textCapabilities: ShapeCapabilities = { ...capabilities, fill: false, border: false, rotate: false, contentSizing: true };
/** Fractions of the card width (left, right) and height (top, bottom) that the label avoids. */
export type TextInset = { top: number; right: number; bottom: number; left: number };
const noTextInset: TextInset = { top: 0, right: 0, bottom: 0, left: 0 };
const even = (x: number, y = x): Partial<TextInset> => ({ top: y, right: x, bottom: y, left: x });
export const textInsets = {
  // The rectangle inscribed in a diamond keeps every wrapped line inside the outline.
  diamond: even(.25),
  ellipse: even(.15),
} as const;

export const defaultShapeStyle = {
  fill: "#ffffff", fillOpacity: 100, border: "#cbd6d1", borderOpacity: 100, borderWidth: 0.5,
  textColor: "#233228", fontSize: 14, horizontalAlign: "center", verticalAlign: "center",
} as const satisfies ShapePaint;

export function shape(name: string, category: string, width: number, height: number,
  outline: readonly OutlinePoint[], quickOrder?: number, details: readonly (readonly OutlinePoint[])[] = [],
  options?: {
    capabilities?: ShapeCapabilities; style?: ShapePaint; renderer?: "text" | "container" | "icon";
    /** Share of the card kept clear on each side so labels stay inside the drawn outline. */
    textInset?: Partial<TextInset>;
    /** Labels of outgoing connections sit next to this card, as answers to its question. */
    branchLabels?: boolean;
  }) {
  return {
    name, category, renderer: options?.renderer ?? "geometric" as const, size: { width, height }, outline, details, quickOrder,
    rectangularPerimeter: outline === box,
    ports: shapeSides.map((side) => ({ id: side, side, offset: .5 })),
    capabilities: options?.capabilities ?? capabilities,
    style: options?.style ?? defaultShapeStyle,
    textInset: { ...noTextInset, ...options?.textInset },
    branchLabels: options?.branchLabels ?? false,
  };
}

export type ShapeDefinition = ReturnType<typeof shape> & {
  description?: string;
  vendor?: string;
  subcategory?: string;
  tags?: readonly string[];
  aliases?: readonly string[];
  asset?: string;
  defaultLabel?: string;
  legacyGeometricNode?: true;
};

export type IconShape = {
  name: string;
  description: string;
  tags: readonly string[];
  aliases?: readonly string[];
  asset: string;
  subcategory?: string;
  legacyGeometricNode?: true;
};

export function iconShapes<const Id extends string>(
  category: string,
  entries: Record<Id, IconShape>,
  vendor?: string,
): Record<Id, ShapeDefinition> {
  return Object.fromEntries(Object.entries<IconShape>(entries).map(([id, entry]) => [
    id, {
      ...shape(entry.name, category, 128, 80, box, undefined, [], {
        capabilities: { ...capabilities, fill: false, border: false, verticalTextAlignment: false, minSize: inputLimits.iconShapeDimension },
        style: { ...defaultShapeStyle, fontSize: 13 },
      }),
      ...entry, vendor, renderer: "icon", defaultLabel: entry.name,
    },
  ])) as Record<Id, ShapeDefinition>;
}
