import { randomUUID } from "node:crypto";
import { inputLimits } from "@/lib/input-limits";
import {
  executeTool,
  geometryBaseline,
  introducedDiagnostics,
  repairPlacement,
  type ToolScope,
} from "@/modules/ai/tools";
import { scopeViolation } from "@/modules/ai/scope";
import { canonicalDiagramContent } from "@/modules/ai/stamp";
import { stripBlankText } from "@/modules/diagram/domain/commands";
import { diagramSchema, type Diagram } from "@/modules/diagram/domain/schema";
import { isShapeId } from "@/modules/diagram/domain/shapes";
import { getEdgeSegments } from "@/modules/diagram/geometry/routes";
import { analyzeDiagram, geometrySeverity } from "@/modules/diagram/geometry/analysis";
import { Failure, type FailureIssue, type Operations } from "./contracts";

type Diagnostic = ReturnType<typeof analyzeDiagram>[number];

function toIssue(item: Diagnostic, severity: "error" | "warning"): FailureIssue {
  const elementIds =
    "nodeIds" in item ? item.nodeIds : "edgeIds" in item ? item.edgeIds : [item.edgeId, item.nodeId];
  return { severity, elementIds, code: item.kind, message: item.kind.replaceAll("-", " ") };
}

export function diagnostics(diagram: Diagram) {
  const issues = analyzeDiagram(diagram).flatMap((item) => {
    const severity = geometrySeverity(item, diagram);
    return severity === "informational" ? [] : [toIssue(item, severity)];
  });
  const errors = issues.filter((issue) => issue.severity === "error").length;
  return {
    valid: !errors,
    revision: diagram.revision,
    issues,
    counts: { errors, warnings: issues.length - errors },
  };
}

function checkSize(diagram: Diagram, signal: AbortSignal) {
  if (
    signal.aborted ||
    diagram.nodes.length + diagram.edges.length > inputLimits.mcp.elements ||
    Buffer.byteLength(JSON.stringify(diagram)) > inputLimits.diagramSave.maxBytes
  )
    throw new Failure("LIMIT_EXCEEDED");
}

function changes(diagram: Diagram) {
  const { nodes, edges, nodeOrder } = canonicalDiagramContent(diagram);
  return new Map(
    [...nodes, ...edges].map((item) => [item.id, JSON.stringify([item, nodeOrder.indexOf(item.id)])]),
  );
}

function routes(diagram: Diagram) {
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
  return new Map(diagram.edges.map((edge) => [edge.id, JSON.stringify(getEdgeSegments(edge, nodes, edges))]));
}

export function batch(original: Diagram, operations: Operations | undefined, signal: AbortSignal) {
  const deadline = Date.now() + inputLimits.mcp.timeoutMs;
  checkSize(original, signal);
  const scope: ToolScope = {
    diagram: original,
    selection: [],
    operations: [],
    refs: new Map(),
    baseline: geometryBaseline(original),
    createId: (prefix) => prefix + "-" + randomUUID(),
    maxOperations: inputLimits.mcp.operations,
    pinned: new Set(),
    createdNodes: new Set(),
    createdEdges: new Set(),
  };
  const reserved = new Set([...original.nodes, ...original.edges].map((item) => item.id));
  for (const [operationIndex, op] of (operations ?? []).entries()) {
    if (Date.now() >= deadline) throw new Failure("LIMIT_EXCEEDED");
    // Arguments are already parsed with the corresponding strict AI tool schema.
    const args = op.arguments as {
      nodes?: { type: string; ref?: string; fallback?: string; label?: string }[];
      ref?: string;
      type?: string;
      fallback?: string;
      label?: string;
    };
    for (const item of args.nodes ?? [args]) {
      if (item.ref) {
        if (reserved.has(item.ref) || Object.hasOwn(Object.prototype, item.ref))
          throw new Failure("INVALID_ARGUMENT");
        reserved.add(item.ref);
      }
      if (item.type && !isShapeId(item.type) && !(item.fallback && item.label)) throw new Failure("UNKNOWN_SHAPE");
    }
    const result = executeTool(scope, op.name, args);
    if (!result.ok)
      throw new Failure("VALIDATION_FAILED", undefined, { operationIndex, reason: result.summary });
    checkSize(scope.diagram, signal);
  }
  const regressions = introducedDiagnostics(scope);
  if (regressions.length) repairPlacement(scope, original, regressions, signal);
  const parsed = diagramSchema.safeParse(scope.diagram);
  if (!parsed.success)
    throw new Failure("VALIDATION_FAILED", undefined, {
      reason:
        "The resulting diagram is structurally invalid at " +
        parsed.error.issues
          .slice(0, inputLimits.mcp.failureIssues)
          .map((item) => item.path.join(".") || "root")
          .join(", ") +
        ".",
    });
  const diagram = stripBlankText(parsed.data);
  checkSize(diagram, signal);
  const violation = scopeViolation(original, diagram, scope.operations);
  if (violation) throw new Failure("VALIDATION_FAILED", undefined, { reason: violation });
  const blocking = introducedDiagnostics({ ...scope, diagram })
    .filter((issue) => issue.severity === "error")
    .slice(0, inputLimits.mcp.failureIssues)
    .map((issue) => toIssue(issue, "error"));
  const blocked = blocking.length > 0;
  const before = changes(original),
    after = changes(diagram);
  const affectedIds = [...new Set([...before.keys(), ...after.keys()])].filter(
    (id) => before.get(id) !== after.get(id),
  );
  const previous = routes(original);
  const reroutedEdgeIds = [...routes(diagram)]
    .filter(([id, path]) => previous.has(id) && previous.get(id) !== path)
    .map(([id]) => id);
  const report = diagnostics(diagram);
  if (Date.now() >= deadline || signal.aborted) throw new Failure("LIMIT_EXCEEDED");
  return {
    diagram,
    blocked,
    blocking,
    affectedIds: [...new Set([...affectedIds, ...reroutedEdgeIds])],
    reroutedEdgeIds,
    refs: Object.fromEntries(scope.refs),
    report,
  };
}
