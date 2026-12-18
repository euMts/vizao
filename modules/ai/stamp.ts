import { getNodeOrder } from "@/modules/diagram/domain/node-order";
import { diagramSchema, type Diagram } from "@/modules/diagram/domain/schema";

export function canonicalDiagramContent(diagram: Diagram) {
  const canonical = diagramSchema.parse(JSON.parse(JSON.stringify(diagram)));
  return {
    name: canonical.name,
    nodes: canonical.nodes,
    edges: canonical.edges,
    nodeOrder: getNodeOrder(canonical),
  };
}

export async function diagramStamp(diagram: Diagram) {
  const bytes = new TextEncoder().encode(JSON.stringify(canonicalDiagramContent(diagram)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
