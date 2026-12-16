import { stripBlankText } from "./commands";
import { diagramSchema, type Diagram } from "./schema";

export type StoredDiagramRecord = {
  _id: string;
  schemaVersion: number;
  revision: number;
  name: string;
  nodes: unknown;
  nodeOrder?: unknown;
  edges: unknown;
  viewport: unknown;
};

/** Read a stored diagram without requiring fields that are not part of the document contract. */
export function readStoredDiagram(record: StoredDiagramRecord): Diagram {
  return stripBlankText(diagramSchema.parse({
    id: record._id,
    schemaVersion: record.schemaVersion,
    revision: record.revision,
    name: record.name,
    nodes: record.nodes,
    nodeOrder: record.nodeOrder,
    edges: record.edges,
    viewport: record.viewport,
  }));
}
