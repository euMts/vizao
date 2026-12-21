import { createHash, timingSafeEqual } from "node:crypto";
import { resolveDevelopmentIdentity } from "@/modules/auth/server/access-policy";
import { inputLimits } from "@/lib/input-limits";

export function authenticate(request: Request, env: Record<string, string | undefined>) {
  const identity = resolveDevelopmentIdentity(env);
  if (!identity || env.VIZAO_MCP_ENABLED !== "true") return 404;
  const base = env.VIZAO_BASE_URL ?? "";
  const digest = env.VIZAO_MCP_TOKEN_SHA256 ?? "";
  const expires = env.VIZAO_MCP_EXPIRES_AT ?? "";
  const scopes = env.VIZAO_MCP_SCOPES?.split(",") ?? [];
  const calls = Number(env.VIZAO_MCP_CALLS_PER_MINUTE ?? inputLimits.mcp.maxCalls);
  const origins = env.VIZAO_MCP_ALLOWED_ORIGINS?.split(",") ?? [base];
  // The current identity is restricted to local development. Never infer TLS or host from a proxy.
  if (
    !/^http:\/\/127\.0\.0\.1(:[1-9]\d{0,4})?$/.test(base) ||
    URL.parse(base)?.origin !== base ||
    origins.some(
      (origin) =>
        !/^https?:/.test(origin) ||
        URL.parse(origin)?.origin !== origin ||
        (origin.startsWith("http:") && URL.parse(origin)?.hostname !== "127.0.0.1"),
    ) ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    !Number.isFinite(Date.parse(expires)) ||
    !Number.isInteger(calls) ||
    calls < 1 ||
    calls > inputLimits.mcp.maxCalls ||
    !scopes.includes("diagrams:read") ||
    scopes.some((scope) => !["diagrams:read", "diagrams:write"].includes(scope))
  )
    return 503;
  const origin = request.headers.get("origin");
  if (request.headers.get("host") !== new URL(base).host || (origin !== null && !origins.includes(origin)))
    return 403;
  if (new URL(request.url).search) return 400;
  const token = /^Bearer ([\w-]{43})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (
    !token ||
    Date.parse(expires) <= Date.now() ||
    !timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(digest, "hex"))
  )
    return 401;
  return Object.freeze({
    owner: identity.id,
    base,
    calls,
    write: scopes.includes("diagrams:write"),
    cursorKey: digest,
  });
}
export type Actor = Exclude<ReturnType<typeof authenticate>, number>;
