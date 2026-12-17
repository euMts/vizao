import { inputLimits } from "@/lib/input-limits";

export type AiProviderName = "openai" | "simulated";

export type AiConfig = {
  available: boolean;
  provider: AiProviderName;
  model: string;
  apiKey: string;
  maxToolCalls: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  maxConcurrentRuns: number;
  maxTotalTokens: number;
  reason: string | null;
};

export type AiPublicStatus = {
  available: boolean;
  provider: AiProviderName | null;
  model: string | null;
  reason: string | null;
};

const defaults = {
  maxToolCalls: 30,
  maxOutputTokens: 8192,
  requestTimeoutMs: 120_000,
  maxConcurrentRuns: 1,
  maxTotalTokens: inputLimits.aiTotalTokens.max,
};

function integer(value: string | undefined, fallback: number, min: number, max: number) {
  if (value == null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function readAiConfig(env: Record<string, string | undefined>): AiConfig {
  const provider: AiProviderName = env.AI_PROVIDER === "simulated" ? "simulated" : "openai";
  const model = (env.OPENAI_MODEL ?? "").trim();
  const apiKey = env.OPENAI_API_KEY ?? "";
  const enabled = env.AI_ENABLED === "true";
  const limits = {
    provider,
    model: provider === "simulated" ? "simulated" : model,
    apiKey,
    maxToolCalls: integer(env.AI_MAX_TOOL_CALLS, defaults.maxToolCalls, 1, inputLimits.aiToolCalls.max),
    maxOutputTokens: integer(env.AI_MAX_OUTPUT_TOKENS, defaults.maxOutputTokens, 1, inputLimits.aiOutputTokens.max),
    requestTimeoutMs: integer(env.AI_REQUEST_TIMEOUT_MS, defaults.requestTimeoutMs, inputLimits.aiTimeoutMs.min, inputLimits.aiTimeoutMs.max),
    maxConcurrentRuns: integer(env.AI_MAX_CONCURRENT_RUNS, defaults.maxConcurrentRuns, inputLimits.aiConcurrentRuns.min, inputLimits.aiConcurrentRuns.max),
    maxTotalTokens: defaults.maxTotalTokens,
  };
  if (!enabled) {
    return { ...limits, available: false, reason: "The assistant is turned off for this installation." };
  }
  if (provider === "simulated") {
    if (env.NODE_ENV === "production") {
      return { ...limits, available: false, reason: "The local test assistant is not available in production." };
    }
    return { ...limits, available: true, reason: null };
  }
  if (!apiKey || !model) {
    return { ...limits, available: false, reason: "Set OPENAI_API_KEY and OPENAI_MODEL to use the assistant." };
  }
  return { ...limits, available: true, reason: null };
}

export function publicAiStatus(config: AiConfig): AiPublicStatus {
  return {
    available: config.available,
    provider: config.available ? config.provider : null,
    model: config.available ? config.model : null,
    reason: config.reason,
  };
}
