import { inputLimits } from "@/lib/input-limits";

type Environment = Record<string, string | undefined>;

export const tokenPattern = /^[\w-]{43}$/;

/** Names of the MCP settings that are missing or invalid. Values are never returned: they may hold a misplaced secret. */
export function invalidSettings(env: Environment): string[] {
  const base = env.VIZAO_BASE_URL ?? "";
  const scopes = env.VIZAO_MCP_SCOPES?.split(",") ?? [];
  const calls = Number(env.VIZAO_MCP_CALLS_PER_MINUTE ?? inputLimits.mcp.maxCalls);
  const origins = env.VIZAO_MCP_ALLOWED_ORIGINS?.split(",") ?? [];
  const valid = {
    // The current identity is restricted to local development. Never infer TLS or host from a proxy.
    VIZAO_BASE_URL: /^http:\/\/127\.0\.0\.1(:[1-9]\d{0,4})?$/.test(base) && URL.parse(base)?.origin === base,
    VIZAO_MCP_ALLOWED_ORIGINS: origins.every(
      (origin) =>
        /^https?:/.test(origin) &&
        URL.parse(origin)?.origin === origin &&
        (!origin.startsWith("http:") || URL.parse(origin)?.hostname === "127.0.0.1"),
    ),
    VIZAO_MCP_TOKEN_SHA256: /^[a-f0-9]{64}$/.test(env.VIZAO_MCP_TOKEN_SHA256 ?? ""),
    VIZAO_MCP_EXPIRES_AT: Number.isFinite(Date.parse(env.VIZAO_MCP_EXPIRES_AT ?? "")),
    VIZAO_MCP_CALLS_PER_MINUTE: Number.isInteger(calls) && calls >= 1 && calls <= inputLimits.mcp.maxCalls,
    VIZAO_MCP_SCOPES:
      scopes.includes("diagrams:read") &&
      scopes.every((scope) => ["diagrams:read", "diagrams:write"].includes(scope)),
  };
  return Object.entries(valid).flatMap(([name, ok]) => (ok ? [] : [name]));
}
