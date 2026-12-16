import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cache } from "react";
import manifest from "../assets/shape-packs/manifest.json";
import { registerShapePacks, shapePacks } from "../domain/shapes";

const assetDirectory = join(process.cwd(), "modules/diagram/assets/shape-packs");
const assetIds = Object.keys(manifest);
registerShapePacks(shapePacks, new Set(assetIds));

export const loadShapeAssets = cache(async () => Object.fromEntries(await Promise.all(
  assetIds.map(async (id) => {
    const file = await readFile(join(assetDirectory, id));
    return [id, `data:image/svg+xml;base64,${file.toString("base64")}`];
  }),
)));
