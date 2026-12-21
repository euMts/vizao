import { inputLimits } from "../../../lib/input-limits";
import { type OutlinePoint, type ShapeDefinition } from "./shape-definition";
import { basicPack, diagramPack, flowchartPack, symbolPack, textPack } from "./shape-packs/built-in";
import { containersPack } from "./shape-packs/containers";
import { softwareArchitecture } from "./shape-packs/software-architecture";
import { databasesStorage } from "./shape-packs/databases-storage";
import { messagingStreaming } from "./shape-packs/messaging-streaming";
import { languagesFrameworks } from "./shape-packs/languages-frameworks";
import { infrastructureDevops } from "./shape-packs/infrastructure-devops";
import { observability } from "./shape-packs/observability";
import { networkingSecurity } from "./shape-packs/networking-security";
import { aws } from "./shape-packs/aws";

export { containerTitleRatio, defaultShapeStyle, shapeSides, type OutlineLocation, type OutlinePoint } from "./shape-definition";

export type ShapePack = {
  id: string;
  name: string;
  visible?: boolean;
  shapes: Record<string, ShapeDefinition>;
};

export const shapePacks = [
  basicPack, flowchartPack, diagramPack, containersPack, symbolPack, textPack,
  softwareArchitecture, databasesStorage, messagingStreaming,
  infrastructureDevops, observability, networkingSecurity, languagesFrameworks, aws,
] as const satisfies readonly ShapePack[];

type PackShapeId<Pack> = Pack extends ShapePack ? keyof Pack["shapes"] : never;
export type ShapeId = PackShapeId<(typeof shapePacks)[number]>;

export function registerShapePacks(packs: readonly ShapePack[], assets?: ReadonlySet<string>) {
  const registered = new Map<string, ShapeDefinition & { id: string; pack: string }>();
  const categories = new Map<string, string>();
  for (const pack of packs) {
    if (categories.has(pack.id)) throw new Error(`Duplicate shape pack: ${pack.id}`);
    categories.set(pack.id, pack.name);
    for (const [id, shape] of Object.entries(pack.shapes)) {
      if (registered.has(id)) throw new Error(`Duplicate shape ID: ${id}`);
      if (!/^[a-z][a-zA-Z0-9-]*(\.[a-z][a-z0-9-]*)*$/.test(id) || id.length > inputLimits.id.maxLength ||
          !shape.name || shape.category !== pack.id ||
          (shape.defaultLabel?.length ?? 0) > inputLimits.cardTitle.maxLength) {
        throw new Error(`Invalid shape definition: ${id}`);
      }
      if (shape.renderer === "icon" && (!shape.asset || (assets && !assets.has(shape.asset)))) {
        throw new Error(`Missing asset for shape: ${id}`);
      }
      if (shape.renderer !== "icon" && shape.asset) throw new Error(`Unexpected asset for shape: ${id}`);
      for (const axis of ["width", "height"] as const) {
        if (!(shape.capabilities.minSize[axis] > 0 && shape.size[axis] >= shape.capabilities.minSize[axis] &&
            shape.size[axis] <= inputLimits.dimension.max)) throw new Error(`Invalid dimensions for shape: ${id}`);
      }
      registered.set(id, { ...shape, id, pack: pack.id });
    }
  }
  return Object.fromEntries(registered);
}

export const shapes = registerShapePacks(shapePacks) as Record<ShapeId, ShapeDefinition & { id: ShapeId; pack: string }>;
export const shapeIds = Object.keys(shapes) as ShapeId[];
const libraryPacks = (shapePacks as readonly ShapePack[]).filter((pack) => pack.visible !== false);
export const shapeCategories = Object.fromEntries(libraryPacks.map(({ id, name }) => [id, name]));

export function isShapeId(id: string): id is ShapeId {
  return Object.hasOwn(shapes, id);
}

const searchable = libraryPacks.flatMap((pack) => (Object.keys(pack.shapes) as ShapeId[]).map((id) => {
  const { name, subcategory, vendor, description, tags, aliases } = shapes[id];
  const names = [name, ...(aliases ?? [])].map((value) => value.toLowerCase());
  const fields = [
    names,
    [id, pack.name, subcategory, vendor, ...(tags ?? [])].flatMap((value) => value ? [value.toLowerCase()] : []),
    description ? [description.toLowerCase()] : [],
  ];
  return { id, fields, names };
}));

export function searchShapes(query: string): ShapeId[] {
  const text = query.slice(0, inputLimits.shapeSearch.maxLength).toLowerCase().trim().replace(/\s+/g, " ");
  if (!text) return searchable.map(({ id }) => id);
  const terms = text.split(" ");
  return searchable.flatMap(({ id, fields, names }) => {
    const scores = terms.map((term) => fields.findIndex((values) => values.some((value) => value.includes(term))));
    if (scores.includes(-1)) return [];
    const match = names[0] === text ? 0 : names.includes(text) ? 1 :
      names.some((name) => name.startsWith(text)) ? 2 : scores.every((score) => score === 0) ? 3 : 4;
    return [{ id, match, score: scores.reduce((total, score) => total + score, 0) }];
  }).sort((a, b) => a.match - b.match || a.score - b.score).map(({ id }) => id);
}

export function searchShapeLibrary(query: string) {
  const matches = searchShapes(query);
  return libraryPacks.flatMap((pack) => {
    const groups = new Map<string, ShapeId[]>();
    for (const id of matches) {
      if (shapes[id].pack !== pack.id) continue;
      const group = shapes[id].subcategory ?? "";
      const items = groups.get(group) ?? [];
      items.push(id);
      groups.set(group, items);
    }
    // Keep the library's subcategory order while ranking results inside each group.
    const subcategories = new Set(Object.values(pack.shapes).map(({ subcategory }) => subcategory ?? ""));
    const sections = [...subcategories].flatMap((name) => {
      const items = groups.get(name);
      return items?.length ? [{ name, items }] : [];
    });
    return sections.length ? [{ id: pack.id, name: pack.name, groups: sections }] : [];
  });
}

export function outlinePoints(points: readonly OutlinePoint[], size = { width: 100, height: 100 }) {
  return points.map(({ x, y }) => `${x * size.width},${y * size.height}`).join(" ");
}
