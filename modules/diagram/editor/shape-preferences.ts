import { isShapeId, shapeCategories, shapes, type ShapeId } from "../domain/shapes";

const storageKey = "vizao.recentShapes";
const recentLimit = 4;

function isLibraryShape(value: unknown): value is ShapeId {
  return typeof value === "string" && isShapeId(value) && Object.hasOwn(shapeCategories, shapes[value].category);
}

function normalizeRecentShapes(value: unknown): ShapeId[] {
  return Array.isArray(value) ? [...new Set(value.filter(isLibraryShape))].slice(0, recentLimit) : [];
}

export function createShapePreferences(getStorage: () => Pick<Storage, "getItem" | "setItem"> = () => window.localStorage) {
  let recent: ShapeId[] = [];
  let storageUnavailable = false;

  function getRecentShapes(): ShapeId[] {
    if (storageUnavailable) return recent;
    try {
      return normalizeRecentShapes(JSON.parse(getStorage().getItem(storageKey) ?? "[]"));
    } catch {
      return recent;
    }
  }

  return {
    getRecentShapes,
    recordPlacement(id: ShapeId) {
      if (!isLibraryShape(id)) return;
      recent = normalizeRecentShapes([id, ...getRecentShapes()]);
      try {
        getStorage().setItem(storageKey, JSON.stringify(recent));
        storageUnavailable = false;
      } catch {
        storageUnavailable = true;
      }
    },
  };
}
