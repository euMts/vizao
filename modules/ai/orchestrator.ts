import { inputLimits } from "@/lib/input-limits";
import type { Diagram } from "@/modules/diagram/domain/schema";
import type { AiConfig } from "./config";
import { assistantInstructions, buildTurn, historyBudget } from "./context";
import { AiProviderError, isTimeoutSignal } from "./errors";
import type { AiStreamEvent } from "./events";
import { providerFailure, type AiProvider, type ProviderItem } from "./provider";
import { summarizeOperations } from "./summary";
import { diagramStamp } from "./stamp";
import { executeTool, geometryBaseline, introducedDiagnostics, toolCatalog, type ToolScope } from "./tools";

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
};

export type AssistantRunResult = {
  status: "completed" | "cancelled" | "failed";
  text: string;
  operations: ToolScope["operations"];
  summary: string[];
  usage: { inputTokens: number; outputTokens: number };
  error?: { code: string; message: string };
};

export async function runAssistant(input: AssistantRunInput): Promise<AssistantRunResult> {
  const scope: ToolScope = {
    diagram: input.diagram,
    selection: input.selection,
    operations: [],
    refs: new Map(),
    baseline: geometryBaseline(input.diagram),
    createId: input.createId,
    maxOperations: inputLimits.aiOperations.max,
  };
  const usage = { inputTokens: 0, outputTokens: 0 };
  const items: ProviderItem[] = [
    ...historyBudget([...input.history]).map((message) => ({ role: message.role, content: message.content })),
    { role: "user", content: buildTurn(input.diagram, input.selection, await diagramStamp(input.diagram), input.content) },
  ];
  let toolCalls = 0;
  let text = "";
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
        onDelta: (delta) => {
          text += delta;
          input.emit({ type: "message.delta", runId: input.runId, text: delta });
        },
      });
    } catch (error) {
      const failure = providerFailure(error, input.signal);
      if (failure === "cancelled") return cancelled(usage, isTimeoutSignal(input.signal));
      return failed(usage, failure.code, failure.message);
    }
    usage.inputTokens += turn.usage.inputTokens;
    usage.outputTokens += turn.usage.outputTokens;
    if (usage.inputTokens + usage.outputTokens > input.config.maxTotalTokens) {
      return failed(usage, "limit", "This request reached the token limit.");
    }
    if (turn.status === "incomplete" && !turn.toolCalls.length) {
      return failed(usage, "incomplete", new AiProviderError("incomplete").message);
    }
    if (!turn.toolCalls.length) {
      text = turn.text || text;
      const summary = [...summarizeOperations(scope.operations)];
      const introduced = scope.operations.length ? introducedDiagnostics(scope) : [];
      if (introduced.length) summary.push(`Geometry reported ${introduced.length} new issue${introduced.length === 1 ? "" : "s"}.`);
      return { status: "completed", text, operations: scope.operations, summary, usage };
    }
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
      const result = args == null
        ? { ok: false as const, summary: "The tool arguments are not valid." }
        : executeTool(scope, call.name, args);
      toolCalls += 1;
      if (result.ok) input.emit({ type: "tool.completed", runId: input.runId, callId: call.callId, name: call.name, summary: result.summary });
      else input.emit({ type: "tool.failed", runId: input.runId, callId: call.callId, name: call.name, message: result.summary });
      const output = JSON.stringify(result.ok ? { summary: result.summary, data: result.data } : { error: result.summary }).slice(0, inputLimits.aiToolResult.maxChars);
      items.push({ type: "function_call", callId: call.callId, name: call.name, arguments: call.arguments });
      items.push({ type: "function_call_output", callId: call.callId, output });
      if (!result.ok && result.fatal) fatal = true;
    }
    text = "";
    if (fatal) return failed(usage, "limit", "This request reached the operation limit.");
  }
}

function cancelled(usage: AssistantRunResult["usage"], timeout: boolean): AssistantRunResult {
  if (timeout) return failed(usage, "timeout", new AiProviderError("timeout").message);
  return { status: "cancelled", text: "", operations: [], summary: [], usage };
}

function failed(usage: AssistantRunResult["usage"], code: string, message: string): AssistantRunResult {
  return { status: "failed", text: "", operations: [], summary: [], usage, error: { code, message } };
}
