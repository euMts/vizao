import { inputLimits } from "../../../lib/input-limits";
import type { DiagramPreview } from "./thumbnail";

export const diagramSorts = ["updated", "name"] as const;
export type DiagramSort = (typeof diagramSorts)[number];

export type DiagramSummary = {
  id: string;
  name: string;
  revision: number;
  updatedAt: string;
  preview: DiagramPreview;
};

export function filterDiagramsByName<T extends { name: string }>(diagrams: readonly T[], query: string) {
  const needle = query.trim().slice(0, inputLimits.diagramSearch.maxLength).toLocaleLowerCase("en");
  if (!needle) return [...diagrams];
  return diagrams.filter((diagram) => diagram.name.toLocaleLowerCase("en").includes(needle));
}

export function sortDiagrams<T extends { name: string; updatedAt: string }>(diagrams: readonly T[], sort: DiagramSort) {
  return [...diagrams].sort((left, right) => {
    if (sort === "name") {
      const byName = left.name.localeCompare(right.name, "en", { sensitivity: "base" });
      return byName || right.updatedAt.localeCompare(left.updatedAt);
    }
    const byTime = right.updatedAt.localeCompare(left.updatedAt);
    return byTime || left.name.localeCompare(right.name, "en", { sensitivity: "base" });
  });
}
