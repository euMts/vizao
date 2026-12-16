import { inputLimits } from "../../../lib/input-limits";
import { diagramSchema, type Diagram } from "./schema";

export { diagramSorts, filterDiagramsByName, sortDiagrams, type DiagramSort, type DiagramSummary } from "./library";

const copyPrefix = "Copy of ";

export function copyDiagramName(name: string) {
  const next = `${copyPrefix}${name}`.slice(0, inputLimits.diagramName.maxLength).trim();
  return next.length >= inputLimits.diagramName.minLength ? next : name;
}

export function duplicateDiagram(source: Diagram, id: string): Diagram {
  const copy = structuredClone(source);
  return diagramSchema.parse({
    ...copy,
    id,
    revision: 0,
    name: copyDiagramName(copy.name),
  });
}
