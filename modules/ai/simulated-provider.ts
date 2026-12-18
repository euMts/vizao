import { AiProviderError, type ProviderErrorCode } from "./errors";
import type { AiProvider, ProviderItem, ProviderTurn } from "./provider";
import { contextMarker, requestMarker } from "./context";

type SimNode = { id: string; type: string; label?: string };
type SimContext = { edges?: { id: string }[]; nodes?: SimNode[]; selection?: string[]; counts?: { nodes?: number } };
type Plan = {
  tools: { name: string; arguments: Record<string, unknown> }[];
  text: string;
  error?: ProviderErrorCode;
  hang?: boolean;
  refineFrontendRoute?: boolean;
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

function planFor(request: string, context: SimContext, history: readonly ProviderItem[]): Plan {
  const text = request.toLowerCase();
  const nodes = context.nodes ?? [];
  if (text.includes("simulate rate limit")) return { tools: [], text: "", error: "rate_limit" };
  if (text.startsWith("pause")) return { tools: [], text: "", hang: true };
  if (text === "simulate excessive deletion" || text === "simulate selective deletion") {
    const target = nodes.find((node) => node.label === "Remove API");
    if (target) return { tools: [
      ...(text === "simulate excessive deletion" ? [{ name: "delete_edges", arguments: { ids: (context.edges ?? []).map(({ id }) => id) } }] : []),
      { name: "delete_nodes", arguments: { ids: [target.id] } },
    ], text: "Done." };
  }
  if (text === "simulate markdown") return { tools: [], text: "### Architecture\n\n**Services** and *dependencies*.\n\n1. API\n   - Database\n\n| Component | Role |\n|---|---|\n| API | Entry |\n\n`inline`\n\n```text\nflow\n```\n\n---\n\n[Documentation](https://example.com)\n\n<script>alert(1)</script>\n\n[Unsafe](javascript:alert(1))" };
  if (text === "simulate geometry rejection") {
    const container = nodes.find((node) => node.type === "container.vpc");
    if (container) return { tools: [{ name: "create_nodes", arguments: { nodes: [
      { type: "rectangle", parent: container.id },
    ] } }], text: "Done." };
  }
  if (text.includes("replace redis") && text.includes("external api")) {
    const cache = nodes.find((node) => node.type === "technology.redis");
    if (cache) return { tools: [{ name: "replace_node_type", arguments: {
      id: cache.id, type: "architecture.external-service", label: "External API",
    } }], text: "Done." };
  }

  if (text.includes("simulate false success")) return { tools: [], text: "I created three connections." };
  if (text.includes("angular") && text.includes("spring boot")) {
    const includeBroker = text.includes("rabbitmq");
    return {
      refineFrontendRoute: includeBroker,
      tools: [
        { name: "create_nodes", arguments: { nodes: [
          { ref: "web", type: "technology.angular", label: "Angular", position: { x: 80, y: 270 } },
          { ref: "api", type: "technology.spring-boot", label: "Spring Boot", position: { x: 400, y: 270 } },
          { ref: "db", type: "technology.postgresql", label: "PostgreSQL", position: { x: 418, y: 515 } },
          { ref: "cache", type: "technology.redis", label: "Redis", position: { x: 735, y: 255 } },
          ...(includeBroker ? [
            { ref: "broker", type: "technology.rabbitmq", label: "RabbitMQ", position: { x: 415, y: 55 } },
          ] : []),
        ] } },
        { name: "create_edges", arguments: { edges: [
          { source: "web", target: "api" }, { source: "api", target: "db" }, { source: "api", target: "cache" },
          ...(includeBroker ? [{ source: "api", target: "broker" }] : []),
        ] } },
      ],
      text: "Created four cards and ten connections.",
    };
  }
  if (text.includes("rabbitmq")) {
    const broker = nodes.find((node) => node.type === "technology.rabbitmq");
    if (broker && /delete|remove/.test(text)) return { tools: [{ name: "delete_nodes", arguments: { ids: [broker.id] } }], text: "Removed RabbitMQ." };
    const api = nodes.find((node) => node.label === "Spring Boot" || node.type === "architecture.api");
    if (!broker && api) {
      return {
        tools: [
          { name: "create_nodes", arguments: { nodes: [
            { ref: "broker", type: "technology.rabbitmq", position: { x: 415, y: 55 } },
          ] } },
          { name: "create_edges", arguments: { edges: [{ source: api.id, target: "broker" }] } },
        ],
        text: "Added RabbitMQ.",
      };
    }
  }
  if (text.includes("previous database") || text.includes("which database did")) {
    return { tools: [], text: history.some((item) => "role" in item && item.content.includes("PostgreSQL"))
      ? "The earlier database was PostgreSQL." : "The conversation contains no earlier database." };
  }

  if (text.includes("e-commerce") || text.includes("ecommerce")) {
    return {
      tools: [
        { name: "create_nodes", arguments: { nodes: [
          { ref: "web", type: "architecture.web-application", label: "Web" },
          { ref: "gateway", type: "architecture.api-gateway", label: "Gateway" },
          { ref: "api", type: "architecture.api", label: "Orders API" },
          { ref: "worker", type: "architecture.worker", label: "Worker" },
          { ref: "db", type: "technology.postgresql", label: "PostgreSQL" },
          { ref: "cache", type: "technology.redis", label: "Redis" },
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
      tools: [{ name: "replace_node_type", arguments: { id: database.id, type, label: type.endsWith("sqlite") ? "SQLite" : "MongoDB" } }],
      text: type.endsWith("sqlite") ? "Replaced PostgreSQL with SQLite and kept its connections." : "Replaced the database.",
    };
  }
  if (text.includes("redis") || text.includes("cache")) {
    return {
      tools: [{ name: "create_nodes", arguments: { nodes: [{ ref: "cache", type: "technology.redis", label: "Redis" }] } }],
      text: "Added a cache using the registered Redis shape.",
    };
  }
  if (text.includes("organize") || text.includes("layout")) {
    const ids = (context.selection ?? []).filter((id) => nodes.some((node) => node.id === id));
    if (ids.length < 2) return { tools: [], text: "Select at least two cards to organize." };
    return {
      tools: [{ name: "layout_nodes", arguments: { ids, strategy: "hierarchical", gap: 80 } }],
      text: "Organized the selected cards.",
    };
  }
  if (text.includes("vpc")) {
    const children = (context.selection?.length ? context.selection : nodes.filter((node) => !node.type.startsWith("container.") && node.label !== "Angular").map((node) => node.id)).slice(0, 40);
    return {
      tools: [
        { name: "create_container", arguments: { type: "rectangle", label: "VPC" } },
        { name: "create_container", arguments: { type: "container.vpc", label: "VPC", ref: "vpc", children, fit: true } },
      ],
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
      const plan = planFor(requestText(content), contextOf(content), items.slice(0, -1));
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
      if (plan.refineFrontendRoute && !items.some((item) => "type" in item &&
          item.type === "function_call_output" && item.callId === "sim_frontend_route")) {
        const result = items.find((item) => "type" in item &&
          item.type === "function_call_output" && item.callId.endsWith("_create_edges"));
        if (result && "type" in result && result.type === "function_call_output") {
          const { data } = JSON.parse(result.output) as { data?: { ids?: string[] } };
          if (data?.ids?.[0]) return turn("", [{
            callId: "sim_frontend_route",
            name: "update_edges",
            arguments: JSON.stringify({ updates: [{ id: data.ids[0], kind: "straight" }] }),
          }]);
        }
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
