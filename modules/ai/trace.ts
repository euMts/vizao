import type { Diagram } from "@/modules/diagram/domain/schema";
import type { DiagramCommand } from "@/modules/diagram/domain/commands";
import { analyzeDiagram, geometrySeverity } from "@/modules/diagram/geometry/analysis";
import { createRouteIndex } from "@/modules/diagram/geometry/route-index";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";

export type AiTrace = {
  record(event: string, data: unknown): void;
  state(event: string, diagram: Diagram, operations: readonly DiagramCommand[], detail?: unknown): void;
};

/** The comparison index is private to the trace; production validation still uses its original routes. */
export function createAiTrace(write: (event: string, data: unknown) => void, active = () => true): AiTrace {
  let enabled = true;
  const record = (event: string, data: unknown) => {
    if (!enabled || !active()) return;
    try { write(event, data); } catch { enabled = false; }
  };
  const index = createRouteIndex((decision) => record("comparison.cache", decision));
  return {
    record,
    state(event, diagram, operations, detail) {
      if (!enabled || !active()) return;
      try {
        const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
        const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
        index.bind(diagram.id);
        record(event, {
          diagram, operations, detail,
          routes: diagram.edges.map((edge) => {
            const segments = getEdgeSegments(edge, nodes, edges);
            const cached = index.read(edge, nodes, edges);
            return { edgeId: edge.id, segments, cached, matches: JSON.stringify(segments) === JSON.stringify(cached) };
          }),
          diagnostics: analyzeDiagram(diagram).map((issue) => ({ ...issue, severity: geometrySeverity(issue, diagram) })),
          indexedDiagnostics: analyzeDiagram(diagram, { routes: index }).map((issue) => ({ ...issue, severity: geometrySeverity(issue, diagram) })),
        });
      } catch { enabled = false; }
    },
  };
}
