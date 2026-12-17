import { AiProviderError, type ProviderErrorCode } from "./errors";
import type { AiProvider, ProviderItem, ProviderTurn } from "./provider";
import { contextMarker, requestMarker } from "./context";

type SimNode = { id: string; type: string; label?: string };
type SimContext = { nodes?: SimNode[]; selection?: string[]; counts?: { nodes?: number } };
type Plan = {
  tools: { name: string; arguments: Record<string, unknown> }[];
  text: string;
  error?: ProviderErrorCode;
  hang?: boolean;
};

function userText(items: readonly ProviderItem[]) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if ("role" in item && item.role === "user") return item.content;
  }
  return "";
}

function requestText(content: string) {
  const marker = content.lastIndexOf(requestMarker);
  return (marker === -1 ? content : content.slice(marker + requestMarker.length)).trim();
}

function contextOf(content: string): SimContext {
  const start = content.indexOf(contextMarker);
  const end = content.indexOf(requestMarker);
  if (start === -1 || end <= start) return {};
  try {
    return JSON.parse(content.slice(start + contextMarker.length, end)) as SimContext;
  } catch {
    return {};
  }
}

function planFor(request: string, context: SimContext): Plan {
  const text = request.toLowerCase();
  const nodes = context.nodes ?? [];
  if (text.includes("simulate rate limit")) return { tools: [], text: "", error: "rate_limit" };
  if (text.startsWith("pause")) return { tools: [], text: "", hang: true };
  if (text.includes("e-commerce") || text.includes("ecommerce")) {
    return {
      tools: [
        { name: "create_nodes", arguments: { nodes: [
          { ref: "web", type: "architecture.web-application", label: "Web" },
          { ref: "gateway", type: "architecture.api-gateway", label: "Gateway" },
          { ref: "api", type: "architecture.api", label: "Orders API" },
          { ref: "worker", type: "architecture.worker", label: "Worker" },
          { ref: "db", type: "technology.postgresql", label: "PostgreSQL" },
          { ref: "cache", type: "aws.elasticache", label: "Redis" },
        ] } },
        { name: "create_edges", arguments: { edges: [
          { source: "web", target: "gateway" },
          { source: "gateway", target: "api" },
          { source: "api", target: "db" },
          { source: "api", target: "cache" },
          { source: "api", target: "worker" },
        ] } },
        { name: "layout_nodes", arguments: { ids: ["web", "gateway", "api", "worker", "db", "cache"], strategy: "horizontal", gap: 56 } },
      ],
      text: "Created an e-commerce architecture with the registered shapes.",
    };
  }
  if (text.includes("mongodb") || (text.includes("sqlite") && text.includes("replace"))) {
    const type = text.includes("mongodb") ? "technology.mongodb" : "technology.sqlite";
    const database = nodes.find((node) => node.type === "technology.postgresql");
    if (!database) return { tools: [], text: "PostgreSQL is not on this diagram." };
    return {
      tools: [{ name: "replace_node_type", arguments: { id: database.id, type, ...(type.endsWith("sqlite") ? { label: "SQLite" } : {}) } }],
      text: type.endsWith("sqlite") ? "Replaced PostgreSQL with SQLite and kept its connections." : "Replaced the database.",
    };
  }
  if (text.includes("redis") || text.includes("cache")) {
    return {
      tools: [{ name: "create_nodes", arguments: { nodes: [{ ref: "cache", type: "aws.elasticache", label: "Redis" }] } }],
      text: "Added a cache using the registered Redis shape.",
    };
  }
  if (text.includes("organize") || text.includes("layout")) {
    const ids = context.selection ?? [];
    if (ids.length < 2) return { tools: [], text: "Select at least two cards to organize." };
    return {
      tools: [{ name: "layout_nodes", arguments: { ids, strategy: "horizontal", gap: 40 } }],
      text: "Organized the selected cards.",
    };
  }
  if (text.includes("vpc")) {
    const children = (context.selection?.length ? context.selection : nodes.filter((node) => !node.type.startsWith("container.")).map((node) => node.id)).slice(0, 40);
    return {
      tools: [{ name: "create_container", arguments: { type: "container.vpc", label: "VPC", ref: "vpc", children, fit: true } }],
      text: "Created a VPC and placed the requested cards inside it.",
    };
  }
  if (text.includes("diagnos") || text.includes("geometry")) {
    return {
      tools: [{ name: "get_geometry_diagnostics", arguments: {} }],
      text: "I checked the geometry without changing the diagram.",
    };
  }
  const count = context.counts?.nodes ?? nodes.length;
  return { tools: [], text: `This diagram has ${count} cards.` };
}

async function streamText(text: string, onDelta: ((text: string) => void) | undefined, signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  const midpoint = Math.ceil(text.length / 2);
  const chunks = text ? [text.slice(0, midpoint), text.slice(midpoint)] : [];
  for (const chunk of chunks) onDelta?.(chunk);
  return text;
}

function turn(text: string, toolCalls: ProviderTurn["toolCalls"] = []): ProviderTurn {
  return { text, toolCalls, usage: { inputTokens: 20, outputTokens: 20 }, status: "completed" };
}

export function createSimulatedProvider(): AiProvider {
  return {
    async complete({ items, signal, onDelta }) {
      const content = userText(items);
      const plan = planFor(requestText(content), contextOf(content));
      if (plan.hang) {
        await new Promise((_, reject) => {
          if (signal.aborted) {
            reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
            return;
          }
          signal.addEventListener("abort", () => {
            reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
          }, { once: true });
        });
      }
      if (plan.error) throw new AiProviderError(plan.error);
      const called = items.some((item) => "type" in item && item.type === "function_call_output");
      if (!called && plan.tools.length) {
        return turn("", plan.tools.map((call, index) => ({
          callId: `sim_${index}_${call.name}`,
          name: call.name,
          arguments: JSON.stringify(call.arguments),
        })));
      }
      const output = items.flatMap((item) => "type" in item && item.type === "function_call_output" ? [item.output] : []).join("\n");
      const text = output.includes("not a registered shape")
        ? "That shape is not in the catalog, so the diagram was not changed."
        : plan.text;
      return turn(await streamText(text, onDelta, signal));
    },
  };
}

export type ScriptedTurn =
  | { kind: "text"; text: string }
  | { kind: "tools"; calls: { name: string; arguments: unknown }[] }
  | { kind: "error"; code: ProviderErrorCode }
  | { kind: "hang" }
  | { kind: "incomplete" };

export function createScriptedProvider(script: readonly ScriptedTurn[]): AiProvider {
  let index = 0;
  return {
    async complete({ signal, onDelta }) {
      const step = script[index] ?? { kind: "text" as const, text: "Done." };
      index += 1;
      if (step.kind === "hang") {
        await new Promise((_, reject) => {
          if (signal.aborted) {
            reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError")), { once: true });
        });
        throw new AiProviderError("timeout");
      }
      if (step.kind === "error") throw new AiProviderError(step.code);
      if (step.kind === "incomplete") return { text: "", toolCalls: [], usage: { inputTokens: 10, outputTokens: 10 }, status: "incomplete" };
      if (step.kind === "tools") {
        return turn("", step.calls.map((call, callIndex) => ({
          callId: `script_${index}_${callIndex}`,
          name: call.name,
          arguments: JSON.stringify(call.arguments),
        })));
      }
      return turn(await streamText(step.text, onDelta, signal));
    },
  };
}
