import { inputLimits } from "@/lib/input-limits";
import type { Diagram } from "@/modules/diagram/domain/schema";
import type { DiagramCommand } from "@/modules/diagram/domain/commands";
import type { AiConfig } from "./config";
import { assistantInstructions, buildTurn, historyBudget } from "./context";
import { AiProviderError, isTimeoutSignal } from "./errors";
import type { AiStreamEvent } from "./events";
import { providerFailure, type AiProvider, type ProviderItem } from "./provider";
import { describeFallback, summarizeChanges } from "./summary";
import type { ShapeId } from "@/modules/diagram/domain/shapes";
import { scopeViolation } from "./scope";
import { diagramStamp } from "./stamp";
import type { AiTrace } from "./trace";
import { executionTimeout } from "./result";
import { executeTool, geometryBaseline, geometryReport, introducedDiagnostics, repairPlacement, toolCatalog, type ToolScope } from "./tools";

export type AssistantRunInput = {
  config: AiConfig;
  provider: AiProvider;
  diagram: Diagram;
  selection: readonly string[];
  history: readonly { role: "user" | "assistant"; content: string }[];
  content: string;
  runId: string;
  signal: AbortSignal;
  createId: (prefix: string) => string;
  emit: (event: AiStreamEvent) => void;
  trace?: AiTrace;
};

export type AssistantRunResult = {
  status: "completed" | "cancelled" | "failed" | "rejected";
  resultStamp?: string;
  text: string;
  operations: ToolScope["operations"];
  summary: string[];
  warnings?: true;
  usage: { inputTokens: number; outputTokens: number };
  error?: { code: string; message: string };
};

export type AiRunMetrics = {
  elapsedMs: number;
  toolCalls: number;
  placementAttempts: number;
  repairAttempts: number;
  baseline: number;
  baselineIssues: { key: string; amounts: readonly number[] }[];
  batches: { operations: { type: string; ids: string[] }[]; issues: { key: string; amount: number; regression: string; severity: string }[] }[];
};

export async function runAssistant(input: AssistantRunInput): Promise<AssistantRunResult & { metrics: AiRunMetrics }> {
  const started = performance.now();
  const metrics: AiRunMetrics = { elapsedMs: 0, toolCalls: 0, placementAttempts: 0, repairAttempts: 0, baseline: 0, baselineIssues: [], batches: [] };
  const trace = input.trace;
  trace?.record("run.input", {
    runId: input.runId, diagram: input.diagram, selection: input.selection, content: input.content,
    history: historyBudget([...input.history]), config: {
      model: input.config.model, provider: input.config.provider, maxToolCalls: input.config.maxToolCalls,
      maxOutputTokens: input.config.maxOutputTokens, maxTotalTokens: input.config.maxTotalTokens,
      requestTimeoutMs: input.config.requestTimeoutMs,
    },
  });
  const tracedInput = trace ? { ...input, createId: (prefix: string) => {
    const id = input.createId(prefix);
    trace.record("id.created", { prefix, id });
    return id;
  } } : input;
  const traceState: { scope?: ToolScope } | undefined = trace ? {} : undefined;
  const result = await executeRun(tracedInput, metrics, traceState);
  if (traceState?.scope) trace?.state("run.final-state", traceState.scope.diagram, traceState.scope.operations, { status: result.status, error: result.error });
  metrics.elapsedMs = Math.round(performance.now() - started);
  const terminal = { ...result, metrics };
  trace?.record("run.result", terminal);
  return terminal;
}

async function executeRun(input: AssistantRunInput, metrics: AiRunMetrics, traceState?: { scope?: ToolScope }): Promise<AssistantRunResult> {
  const scope: ToolScope = {
    diagram: input.diagram,
    selection: input.selection,
    operations: [],
    refs: new Map(),
    baseline: geometryBaseline(input.diagram),
    createId: input.createId,
    maxOperations: inputLimits.aiOperations.max,
    pinned: new Set(),
    createdNodes: new Set(),
    createdEdges: new Set(),
    trace: input.trace,
  };
  if (traceState) traceState.scope = scope;
  input.trace?.state("run.baseline", scope.diagram, scope.operations);
  metrics.baseline = [...scope.baseline.values()].reduce((total, group) => total + group.length, 0);
  metrics.baselineIssues = [...scope.baseline].slice(0, 100).map(([key, amounts]) => ({ key, amounts: amounts.slice(0, 20) }));
  const usage = { inputTokens: 0, outputTokens: 0 };
  const items: ProviderItem[] = [
    ...historyBudget([...input.history]).map((message) => ({ role: message.role, content: message.content })),
    { role: "user", content: buildTurn(input.diagram, input.selection, await diagramStamp(input.diagram), input.content) },
  ];
  let toolCalls = 0;
  const failures = new Map<string, string>();
  const fallbacks = new Map<string, { label: string; type: ShapeId }>();
  const baseStamp = await diagramStamp(input.diagram);
  let geometry: ReturnType<typeof introducedDiagnostics> = [];
  let placementTried = false;
  let previousCall = "";
  const tools = toolCatalog();

  while (true) {
    if (input.signal.aborted) return cancelled(usage, isTimeoutSignal(input.signal));
    let turn;
    try {
      turn = await input.provider.complete({
        model: input.config.model,
        instructions: assistantInstructions(),
        items,
        tools,
        signal: input.signal,
        maxOutputTokens: input.config.maxOutputTokens,

      });
    } catch (error) {
      const failure = providerFailure(error, input.signal);
      input.trace?.record("provider.failure", failure === "cancelled" ? { code: failure } : { code: failure.code, message: failure.message });
      if (failure === "cancelled") return cancelled(usage, isTimeoutSignal(input.signal));
      return failed(usage, failure.code, failure.message);
    }
    input.trace?.record("provider.turn", turn);
    usage.inputTokens += turn.usage.inputTokens;
    usage.outputTokens += turn.usage.outputTokens;
    if (usage.inputTokens + usage.outputTokens > input.config.maxTotalTokens) {
      return failed(usage, "limit", "This request reached the token limit.");
    }
    if (turn.status === "incomplete" && !turn.toolCalls.length) {
      return failed(usage, "incomplete", new AiProviderError("incomplete").message);
    }
    if (input.signal.aborted) return cancelled(usage, isTimeoutSignal(input.signal));
    if (!turn.toolCalls.length) return finish(turn.text);
    if (toolCalls + turn.toolCalls.length > input.config.maxToolCalls) {
      return failed(usage, "limit", "This request reached the tool limit.");
    }
    let fatal = false;
    for (const call of turn.toolCalls) {
      if (input.signal.aborted) return cancelled(usage, isTimeoutSignal(input.signal));
      input.emit({ type: "tool.started", runId: input.runId, callId: call.callId, name: call.name });
      let args: unknown;
      try {
        args = JSON.parse(call.arguments) as unknown;
      } catch {
        args = null;
      }
      const previous = scope.diagram;
      const previousCount = scope.operations.length;
      input.trace?.record("tool.begin", { call, args });
      let result = args == null
        ? { ok: false as const, summary: "The tool arguments are not valid." }
        : executeTool(scope, call.name, args);
      input.trace?.record("tool.execution", { callId: call.callId, result });
      if (!result.ok && call.name === "create_edges" && !metrics.placementAttempts &&
          result.summary === "There is no safe route between these endpoints.") {
        const before = introducedDiagnostics(scope);
        if (before.length) {
          input.trace?.state("recovery.before", scope.diagram, scope.operations, before);
          metrics.placementAttempts += repairPlacement(scope, input.diagram, before, input.signal);
          input.trace?.state("recovery.after", scope.diagram, scope.operations, introducedDiagnostics(scope));
          if (scope.diagram !== previous) {
            result = executeTool(scope, call.name, args);
            input.trace?.record("tool.retry", { callId: call.callId, result });
            if (!result.ok) {
              scope.diagram = previous;
              scope.operations.length = previousCount;
            }
          }
        }
      }
      if (result.ok) {
        failures.delete(call.name);
        const data = result.data as { fallbacks?: { id: string; label: string; type: ShapeId }[] } | null;
        for (const fallback of data?.fallbacks ?? []) fallbacks.set(fallback.id, fallback);
      } else {
        failures.set(call.name, safeExplanation(result.summary, scope.diagram));
      }
      input.trace?.state("tool.result", scope.diagram, scope.operations, { call, result });
      toolCalls += 1;
      metrics.toolCalls = toolCalls;
      const signature = `${call.name}\n${call.arguments}\n${scope.operations.length}:${scope.diagram.nodes.length}:${scope.diagram.edges.length}`;
      const reading = call.name.startsWith("get_") || call.name.startsWith("search_");
      if (!reading && signature === previousCall) {
        if (scope.operations.length) {
          geometry = introducedDiagnostics(scope);
          recordBatch();
        }
        return finish(turn.text);
      }
      previousCall = signature;
      if (result.ok) input.emit({ type: "tool.completed", runId: input.runId, callId: call.callId, name: call.name, summary: result.summary });
      else input.emit({ type: "tool.failed", runId: input.runId, callId: call.callId, name: call.name, message: result.summary });
      const output = JSON.stringify(result.ok ? { summary: result.summary, data: result.data } : { error: result.summary }).slice(0, inputLimits.aiToolResult.maxChars);
      input.trace?.record("tool.output", { callId: call.callId, output });
      items.push({ type: "function_call", callId: call.callId, name: call.name, arguments: call.arguments });
      items.push({ type: "function_call_output", callId: call.callId, output });
      if (!result.ok && result.fatal) fatal = true;
    }
    if (scope.operations.length) {
      geometry = introducedDiagnostics(scope);
      recordBatch();
    }
    if (fatal) return failed(usage, "limit", "This request reached the operation limit.");
  }

  async function finish(text: string): Promise<AssistantRunResult> {
    const violation = scopeViolation(input.diagram, scope.diagram, scope.operations);
    if (violation) return rejected(usage, violation, "scope");
    if (geometry.length && !placementTried && scope.operations.length < scope.maxOperations) {
      placementTried = true;
      input.trace?.state("recovery.before", scope.diagram, scope.operations, geometry);
      metrics.placementAttempts += repairPlacement(scope, input.diagram, geometry, input.signal);
      geometry = introducedDiagnostics(scope);
      input.trace?.state("recovery.after", scope.diagram, scope.operations, geometry);
      recordBatch();
      if (input.signal.aborted) return cancelled(usage, isTimeoutSignal(input.signal));
    }
    input.trace?.state("validation.final", scope.diagram, scope.operations, geometry);
    const blocking = geometry.filter((issue) => issue.severity === "error");
    if (blocking.length) {
      metrics.repairAttempts += 1;
      const kinds = [...new Set(blocking.map(({ kind }) => geometryNames[kind]))].join(", ");
      return rejected(usage, `The assistant could not resolve ${kinds}. No changes were applied.`, "geometry");
    }
    if (failures.size) return rejected(usage, [...failures.values()][0]);
    const finalViolation = scopeViolation(input.diagram, scope.diagram, scope.operations);
    if (finalViolation) return rejected(usage, finalViolation, "scope");
    const resultStamp = scope.operations.length ? await diagramStamp(scope.diagram) : baseStamp;
    if (input.signal.aborted) return cancelled(usage, isTimeoutSignal(input.signal));
    if (resultStamp === baseStamp) {
      const claimed = /(?:^|\bI )(?:(?:have|successfully) )?(?:created|added|removed|deleted|moved|replaced|updated|connected|saved|applied)\b/i.test(text);
      const reply = scope.notice ?? (scope.operations.length || claimed ? "No changes were necessary." : safeExplanation(text, input.diagram));
      return { status: "completed", text: reply, operations: [], summary: [], usage };
    }
    const summary = summarizeChanges(input.diagram, scope.diagram);
    const warnings = geometry.filter((issue) => issue.severity === "warning");
    if (warnings.length) {
      const kinds = [...new Set(warnings.map(({ kind }) => geometryNames[kind]))].join(", ");
      summary.push(`Some new or worsened ${kinds} remain. Review Geometry for details.`);
    }
    const preexisting = geometryReport(scope).preexisting;
    if (preexisting) summary.push("Some preexisting geometry issues remain. Review Geometry for details.");
    for (const node of scope.diagram.nodes) {
      const fallback = fallbacks.get(node.id);
      if (fallback && fallback.type === node.type && fallback.label === node.data.label) {
        summary.push(describeFallback(fallback.label, fallback.type));
      }
    }
    return { status: "completed", text: "", operations: scope.operations, summary, usage, resultStamp, ...(warnings.length || preexisting ? { warnings: true as const } : {}) };
  }

  function recordBatch() {
    const batch = {
      operations: scope.operations.map((command) => ({ type: command.type, ids: operationIds(command).slice(0, inputLimits.aiBatch.max) })),
      issues: geometry.slice(0, 20).map(({ key, amount, regression, severity }) => ({ key, amount, regression, severity })),
    };
    // Keep the initial proposal and the latest refinements for diagnosis.
    if (metrics.batches.length >= 8) metrics.batches.splice(1, 1);
    metrics.batches.push(batch);
    input.trace?.record("validation.batch", { ...batch, issues: geometry });
  }

}

function cancelled(usage: AssistantRunResult["usage"], timeout: boolean): AssistantRunResult {
  if (timeout) return failed(usage, "timeout", executionTimeout);
  return { status: "cancelled", text: "", operations: [], summary: [], usage };
}

function failed(usage: AssistantRunResult["usage"], code: string, message: string): AssistantRunResult {
  return { status: "failed", text: "", operations: [], summary: [], usage, error: { code, message: code === "timeout" ? executionTimeout : message } };
}

function rejected(usage: AssistantRunResult["usage"], message: string, code = "rejected"): AssistantRunResult {
  return { status: "rejected", text: "", operations: [], summary: [], usage, error: { code, message } };
}

function operationIds(command: DiagramCommand): string[] {
  if (command.type === "wrapNodes") return [command.node.id, ...command.ids];
  if ("id" in command) return [command.id];
  if ("ids" in command) return [...command.ids];
  if ("nodeIds" in command) return [...command.nodeIds, ...command.edgeIds];
  if ("node" in command) return [command.node.id];
  if ("nodes" in command) return [...command.nodes, ...command.edges].map(({ id }) => id);
  if ("positions" in command) return command.positions.map(({ id }) => id);
  if ("edge" in command) return [command.edge.id, ...[command.edge.source, command.edge.target].flatMap((endpoint) =>
    endpoint.kind === "attached" ? [endpoint.nodeId] : [])];
  return [];
}

const geometryNames = {
  "node-overlap": "overlapping cards",
  "node-clearance": "insufficient clearance between cards",
  "container-overflow": "cards outside their container",
  "edge-crossing": "crossing connections",
  "edge-touch": "touching connections",
  "edge-overlap": "overlapping connections",
  "edge-proximity": "parallel connections too close together",
  "edge-node-intersection": "connections passing through cards",
  "edge-node-clearance": "connections too close to cards",
} as const;

function safeExplanation(text: string, diagram: Diagram) {
  let clean = text;
  const names = new Map([
    ...diagram.nodes.map((node) => [node.id, node.data.label || "card"] as const),
    ...diagram.edges.map((edge) => [edge.id, edge.data?.label || "connection"] as const),
    [diagram.id, "diagram"],
  ]);
  for (const [id, name] of names) {
    const escaped = id.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&");
    clean = clean.replace(new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "g"), () => name);
  }
  return clean;
}
