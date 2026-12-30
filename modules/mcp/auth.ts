import { createHash, timingSafeEqual } from "node:crypto";
import { resolveDevelopmentIdentity } from "@/modules/auth/server/access-policy";
import { inputLimits } from "@/lib/input-limits";
import { invalidSettings } from "./config";

type Environment = Record<string, string | undefined>;

function tokenMatches(request: Request, digest: string) {
  const token = /^Bearer ([\w-]{43})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  return (
    token !== undefined &&
    timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(digest, "hex"))
  );
}

export function authenticate(request: Request, env: Environment) {
  const identity = resolveDevelopmentIdentity(env);
  if (!identity || env.VIZAO_MCP_ENABLED !== "true") return 404;
  if (invalidSettings(env).length) return 503;
  const base = env.VIZAO_BASE_URL ?? "";
  const digest = env.VIZAO_MCP_TOKEN_SHA256 ?? "";
  const expires = env.VIZAO_MCP_EXPIRES_AT ?? "";
  const scopes = env.VIZAO_MCP_SCOPES?.split(",") ?? [];
  const calls = Number(env.VIZAO_MCP_CALLS_PER_MINUTE ?? inputLimits.mcp.maxCalls);
  const origins = env.VIZAO_MCP_ALLOWED_ORIGINS?.split(",") ?? [base];
  const origin = request.headers.get("origin");
  if (request.headers.get("host") !== new URL(base).host || (origin !== null && !origins.includes(origin)))
    return 403;
  if (new URL(request.url).search) return 400;
  if (Date.parse(expires) <= Date.now() || !tokenMatches(request, digest)) return 401;
  return Object.freeze({
    owner: identity.id,
    base,
    calls,
    write: scopes.includes("diagrams:write"),
    cursorKey: digest,
  });
}
export type Actor = Exclude<ReturnType<typeof authenticate>, number>;

/**
 * Expiry state of a correct token, for the server log only. Call it after `authenticate` accepted the
 * settings. An incorrect token returns null, so the log never confirms anything about it.
 */
export function tokenExpiry(request: Request, env: Environment, now = Date.now()) {
  const expires = Date.parse(env.VIZAO_MCP_EXPIRES_AT ?? "");
  const remaining = expires - now;
  if (!(remaining < inputLimits.mcpToken.warnDays * 86_400_000)) return null;
  if (!tokenMatches(request, env.VIZAO_MCP_TOKEN_SHA256 ?? "")) return null;
  return { state: remaining <= 0 ? "expired" : "expiring", at: new Date(expires).toISOString() } as const;
}
