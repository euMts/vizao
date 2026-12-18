import { revisionConflict, type AiRunResult } from "./result";
import { z } from "zod";
import { inputLimits } from "@/lib/input-limits";
import { diagramSchema, idSchema, type Diagram } from "@/modules/diagram/domain/schema";
import { json, pageLimit, readBoundedJson } from "./body";
import type { RunCanceller } from "./cancel";
import { publicAiStatus, type AiConfig } from "./config";
import { encodeSseEvent, type AiStreamEvent } from "./events";
import { runAssistant } from "./orchestrator";
import type { AiTrace } from "./trace";
import type { AiProvider } from "./provider";
import { diagramStamp } from "./stamp";
import type { AiRun, AiStore } from "./store";

export type AiCaller = { id: string } | null;

export type AiDeps = {
  config: AiConfig;
  store: AiStore;
  provider: AiProvider | null;
  canceller: RunCanceller;
  now: () => string;
  createId: (prefix: string) => string;
  loadDiagram: (ownerId: string, diagramId: string) => Promise<Diagram | null>;
  trace?: (runId: string, diagramId: string) => AiTrace | undefined;
};

const messageSchema = z.strictObject({
  content: z.string().trim().min(1).max(inputLimits.aiMessage.maxLength),
  snapshot: z.unknown(),
  selection: z.array(z.string().max(inputLimits.id.maxLength)).max(500).optional(),
  idempotencyKey: z.string().regex(inputLimits.aiIdempotencyKey.pattern).min(inputLimits.aiIdempotencyKey.minLength).max(inputLimits.aiIdempotencyKey.maxLength),
});

const titleSchema = z.strictObject({
  title: z.string().trim().min(1).max(inputLimits.aiTitle.maxLength).optional(),
});

const applySchema = z.strictObject({
  outcome: z.enum(["validate", "applied", "saved", "rejected", "stale", "save-error", "save-conflict"]),
  revision: z.number().int().nonnegative().optional(),
});

function denied() {
  return json({ error: "Access denied." }, 403);
}

function missing(error = "Not found.") {
  return json({ error }, 404);
}

function sse(produce: (send: (event: AiStreamEvent) => void, signal: AbortSignal) => Promise<void>) {
  const encoder = new TextEncoder();
  const disconnected = new AbortController();
  return new Response(new ReadableStream({
    async start(controller) {
      const send = (event: AiStreamEvent) => {
        try { controller.enqueue(encoder.encode(encodeSseEvent(event))); } catch { /* closed */ }
      };
      try {
        await produce(send, disconnected.signal);
      } catch {
        send({ type: "run.finished", result: { id: "", status: "failed", summary: [], error: { code: "failed", message: "The assistant stopped before finishing." } } });
      } finally {
        try { controller.close(); } catch { /* closed */ }
      }
    },
    cancel() { disconnected.abort(); },
  }), {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

function publicRun(run: AiRun): AiRunResult {
  return {
    id: run.id,
    status: run.status,
    summary: ["applied", "saved", "save-error", "save-conflict"].includes(run.status) ? run.summary : [],
    ...(run.status === "completed" && { text: run.text }),
    ...(run.warnings && { warnings: run.warnings }),
    error: run.error ?? null,
  };
}

function replay(run: AiRun) {
  if (run.status === "running") return json({ error: "An assistant request is already running for this diagram.", runId: run.id }, 409);
  return sse(async (send) => send({ type: "run.finished", result: publicRun(run) }));
}

async function ownedDiagram(deps: AiDeps, caller: AiCaller, diagramId: string) {
  if (!caller) return denied();
  if (!idSchema.safeParse(diagramId).success) return missing("Diagram not found.");
  const diagram = await deps.loadDiagram(caller.id, diagramId);
  return diagram ? { caller, diagram } : missing("Diagram not found.");
}

export function getAiStatus(caller: AiCaller, config: AiConfig) {
  if (!caller) return denied();
  return json(publicAiStatus(config));
}

export async function listAiConversations(deps: AiDeps, caller: AiCaller, diagramId: string, url: URL) {
  const owned = await ownedDiagram(deps, caller, diagramId);
  if (owned instanceof Response) return owned;
  const limit = pageLimit(url.searchParams.get("limit"));
  if (limit == null) return json({ error: "Invalid page." }, 400);
  const cursor = url.searchParams.get("cursor") ?? undefined;
  const page = await deps.store.listConversations(owned.caller.id, diagramId, limit, cursor);
  return json(page);
}

export async function createAiConversation(deps: AiDeps, caller: AiCaller, diagramId: string, request: Request) {
  const owned = await ownedDiagram(deps, caller, diagramId);
  if (owned instanceof Response) return owned;
  const body = await readBoundedJson(request, inputLimits.aiRequest.maxBytes);
  if ("error" in body) return json({ error: body.error }, body.status);
  const parsed = titleSchema.safeParse(body.value);
  if (!parsed.success) return json({ error: "Invalid conversation." }, 400);
  const now = deps.now();
  const created = await deps.store.gate(owned.caller.id, diagramId, () => deps.store.createConversation({
    id: deps.createId("conv"),
    ownerId: owned.caller.id,
    diagramId,
    title: parsed.data.title ?? "New conversation",
    now,
  }));
  if (created === "missing") return missing("Diagram not found.");
  return json(created, 201);
}

export async function getAiConversation(deps: AiDeps, caller: AiCaller, diagramId: string, conversationId: string, url: URL) {
  const owned = await ownedDiagram(deps, caller, diagramId);
  if (owned instanceof Response) return owned;
  if (!idSchema.safeParse(conversationId).success) return missing();
  const conversation = await deps.store.getConversation(owned.caller.id, diagramId, conversationId);
  if (!conversation) return missing();
  const limit = pageLimit(url.searchParams.get("limit"));
  if (limit == null) return json({ error: "Invalid page." }, 400);
  const before = url.searchParams.get("before");
  const beforeSequence = before == null ? undefined : Number(before);
  if (beforeSequence != null && (!Number.isInteger(beforeSequence) || beforeSequence < 1)) return json({ error: "Invalid page." }, 400);
  const messages = await deps.store.listMessages(conversationId, limit, beforeSequence);
  await deps.store.expireRuns(deps.now());
  const records = await deps.store.listRuns(conversationId);
  const recoverable = records.filter((run) => ["applied", "save-error", "save-conflict"].includes(run.status) &&
    owned.diagram.revision > run.baseRevision && run.resultStamp);
  if (recoverable.length) {
    const stamp = await diagramStamp(owned.diagram);
    for (const run of recoverable) {
      if (run.resultStamp !== stamp) continue;
      const result = await deps.store.confirmApply(owned.caller.id, run.id, stamp, deps.now(), "saved");
      if (result === "applied" || result === "already") run.status = "saved";
    }
  }
  const runs = records.map(publicRun);
  const byId = new Map(records.map((run) => [run.id, run]));
  const replies = new Set(messages.messages.filter((message) => message.role === "assistant").map((message) => message.runId));
  const seenReplies = new Set<string>();
  const safeMessages = messages.messages.flatMap((message) => {
    const run = message.runId ? byId.get(message.runId) : undefined;
    if (!run) return [message];
    if (message.role === "assistant") {
      if (seenReplies.has(run.id)) return [];
      seenReplies.add(run.id);
      return [{ ...message, content: run.status === "completed" ? run.text : "" }];
    }
    if (run.status === "running" || replies.has(run.id)) return [message];
    // Cancellation can finalize a run before the streaming worker stores its reply.
    return [message, { ...message, id: `result-${run.id}`, role: "assistant" as const, content: "" }];
  });
  return json({ conversation, ...messages, messages: safeMessages, runs });
}

export async function deleteAiConversation(deps: AiDeps, caller: AiCaller, diagramId: string, conversationId: string) {
  const owned = await ownedDiagram(deps, caller, diagramId);
  if (owned instanceof Response) return owned;
  if (!idSchema.safeParse(conversationId).success) return missing();
  const deleted = await deps.store.gate(owned.caller.id, diagramId, () => deps.store.deleteConversation(owned.caller.id, diagramId, conversationId));
  if (deleted === "missing") return missing("Diagram not found.");
  return deleted ? json({ deleted: true }) : missing();
}

export async function postAiMessage(deps: AiDeps, caller: AiCaller, diagramId: string, conversationId: string, request: Request) {
  const owned = await ownedDiagram(deps, caller, diagramId);
  if (owned instanceof Response) return owned;
  if (!deps.config.available || !deps.provider) return json({ error: deps.config.reason ?? "The assistant is not available on this installation." }, 503);
  if (!idSchema.safeParse(conversationId).success) return missing();
  const conversation = await deps.store.getConversation(owned.caller.id, diagramId, conversationId);
  if (!conversation) return missing();
  const body = await readBoundedJson(request, inputLimits.aiRequest.maxBytes);
  if ("error" in body) return json({ error: body.error }, body.status);
  const parsed = messageSchema.safeParse(body.value);
  if (!parsed.success) return json({ error: "Invalid message." }, 400);
  const snapshot = diagramSchema.safeParse(parsed.data.snapshot);
  if (!snapshot.success || snapshot.data.id !== diagramId) return json({ error: "Invalid diagram." }, 400);
  const now = deps.now();
  await deps.store.expireRuns(now);
  const existing = await deps.store.findByIdempotency(conversationId, parsed.data.idempotencyKey);
  if (existing && existing.ownerId === owned.caller.id && existing.diagramId === diagramId) return replay(existing);
  const baseStamp = await diagramStamp(snapshot.data);
  if (snapshot.data.revision !== owned.diagram.revision || baseStamp !== await diagramStamp(owned.diagram)) {
    return json({ code: "stale", error: revisionConflict }, 409);
  }
  const runId = deps.createId("run");
  const leaseUntil = new Date(Date.parse(now) + deps.config.requestTimeoutMs + 45_000).toISOString();
  const acquired = await deps.store.acquire(owned.caller.id, diagramId, runId, leaseUntil, 1, now);
  if (!acquired) return json({ error: "An assistant request is already running for this diagram." }, 429);
  let streaming = false;
  try {
    const selection = (parsed.data.selection ?? []).filter((id) => idSchema.safeParse(id).success && (
      snapshot.data.nodes.some((node) => node.id === id) || snapshot.data.edges.some((edge) => edge.id === id)
    ));
    const prepared = await deps.store.gate(owned.caller.id, diagramId, async () => {
      const sequence = await deps.store.nextSequence(conversationId);
      await deps.store.appendMessage({
        id: deps.createId("msg"),
        conversationId,
        role: "user",
        content: parsed.data.content,
        runId,
        sequence,
        status: "complete",
        createdAt: now,
      });
      await deps.store.touchConversation(conversationId, now, parsed.data.content.replace(/\s+/g, " ").trim().slice(0, inputLimits.aiTitle.maxLength));
      return deps.store.insertRun({
        id: runId,
        conversationId,
        diagramId,
        ownerId: owned.caller.id,
        model: deps.config.model,
        status: "running",
        baseRevision: snapshot.data.revision,
        baseStamp,
        usage: { inputTokens: 0, outputTokens: 0 },
        operations: [],
        summary: [],
        idempotencyKey: parsed.data.idempotencyKey,
        leaseUntil,
        text: "",
        createdAt: now,
        updatedAt: now,
      });
    });
    if (prepared === "missing") return missing("Diagram not found.");
    if (prepared === "duplicate") {
      const duplicate = await deps.store.findByIdempotency(conversationId, parsed.data.idempotencyKey);
      return duplicate ? replay(duplicate) : json({ error: "The assistant could not start." }, 409);
    }
    const history = await deps.store.listMessages(conversationId, inputLimits.aiHistory.maxMessages);
    const previousRuns = new Map((await deps.store.listRuns(conversationId)).map((run) => [run.id, run]));
    const prior = history.messages.filter((message) => message.runId !== runId).map((message) => {
      const run = message.runId ? previousRuns.get(message.runId) : undefined;
      if (message.role !== "assistant" || !run?.operations.length) return message;
      return { ...message, content: run.status === "saved" ? run.summary.join(" ") : "The application has no saved result for that proposed edit." };
    });
    streaming = true;
    const provider = deps.provider;
    return sse(async (send, disconnected) => {
      let awaitingClient = false;
      const local = new AbortController();
      deps.canceller.register(runId, local);
      const signal = AbortSignal.any([request.signal, disconnected, local.signal, AbortSignal.timeout(deps.config.requestTimeoutMs)]);
      const trace = deps.trace?.(runId, diagramId);
      try {
        send({ type: "run.started", runId, conversationId });
        let result = await runAssistant({
          config: deps.config,
          provider,
          diagram: snapshot.data,
          selection,
          history: prior.map((message) => ({ role: message.role, content: message.content })),
          content: parsed.data.content,
          runId,
          signal,
          createId: deps.createId,
          emit: send,
          trace,
        });
        const needsRevision = result.operations.length || result.error?.code === "geometry";
        if (needsRevision) {
          const current = await deps.loadDiagram(owned.caller.id, diagramId).catch(() => null);
          trace?.record("handler.revision", { baseRevision: snapshot.data.revision, savedRevision: current?.revision ?? null });
          if (current && current.revision !== snapshot.data.revision) {
            result = { ...result, status: "rejected", text: "", operations: [], summary: [],
              error: { code: "stale", message: revisionConflict } };
          } else if (!current && result.operations.length) {
            result = { ...result, status: "failed", text: "", operations: [], summary: [],
              error: { code: "revision-unavailable", message: "The saved revision could not be verified. No changes were applied." } };
          }
        }
        const finishedAt = deps.now();
        const status = result.error?.code === "stale" ? "stale" : result.status === "completed" && result.resultStamp ? "ready" : result.status;
        trace?.record("handler.result", { status, result });
        const saved = await deps.store.gate(owned.caller.id, diagramId, () => deps.store.finishRun(runId, finishedAt, {
          status,
          usage: result.usage,
          metrics: result.metrics,
          operations: status === "ready" ? result.operations : [],
          summary: status === "ready" ? result.summary : [],
          ...(status === "ready" && result.warnings ? { warnings: true as const } : {}),
          text: result.text,
          ...(status === "ready" ? { resultStamp: result.resultStamp } : {}),
          ...(result.error ? { error: result.error } : {}),
        }));
        if (saved === "missing" || !saved) {
          const current = await deps.store.getRun(owned.caller.id, diagramId, conversationId, runId);
          const terminal = current ? publicRun(current) : {
            id: runId, status: result.status === "cancelled" ? "cancelled" as const : "interrupted" as const, summary: [], error: null,
          };
          send({ type: "run.finished", result: terminal });
          return;
        }
        const sequence = await deps.store.nextSequence(conversationId);
        await deps.store.gate(owned.caller.id, diagramId, () => deps.store.appendMessage({
          id: deps.createId("msg"),
          conversationId,
          role: "assistant",
          content: status === "completed" ? result.text : "",
          runId,
          sequence,
          status: result.status === "completed" ? "complete" : result.status === "cancelled" ? "cancelled" : "failed",
          createdAt: finishedAt,
        }));
        if (saved.status === "ready" && saved.resultStamp) {
          awaitingClient = true;
          send({
            type: "diagram.operations.ready",
            runId,
            diagramId,
            baseRevision: saved.baseRevision,
            baseStamp: saved.baseStamp,
            resultStamp: saved.resultStamp,
            operations: saved.operations,
            summary: saved.summary,
            ...(saved.warnings && { warnings: saved.warnings }),
          });
        }
        trace?.record("handler.persisted", { status: saved.status, resultStamp: saved.resultStamp, error: saved.error });
        if (saved.status === "completed" && saved.text) {
          // Only finalized explanatory/no-op content is streamed. Model edit claims
          // stay private until the application validates and saves the batch.
          for (let offset = 0; offset < saved.text.length; offset += 256) send({ type: "assistant.text.delta", runId, text: saved.text.slice(offset, offset + 256) });
        }
        send({ type: "run.finished", result: publicRun(saved) });
      } finally {
        deps.canceller.forget(runId);
        if (!awaitingClient) await deps.store.release(owned.caller.id, diagramId, runId);
      }
    });
  } finally {
    if (!streaming) await deps.store.release(owned.caller.id, diagramId, runId);
  }
}

export async function cancelAiRun(deps: AiDeps, caller: AiCaller, diagramId: string, conversationId: string, runId: string) {
  const owned = await ownedDiagram(deps, caller, diagramId);
  if (owned instanceof Response) return owned;
  if (!idSchema.safeParse(conversationId).success || !idSchema.safeParse(runId).success) return missing();
  const run = await deps.store.cancelRun(owned.caller.id, diagramId, conversationId, runId, deps.now());
  if (!run) return missing();
  deps.canceller.abort(runId);
  if (run.status === "cancelled" && run.resultStamp) await deps.store.release(owned.caller.id, diagramId, runId);
  return json({ cancelled: run.status === "cancelled", status: run.status });
}

export async function confirmAiApply(deps: AiDeps, caller: AiCaller, diagramId: string, conversationId: string, runId: string, request: Request) {
  const owned = await ownedDiagram(deps, caller, diagramId);
  if (owned instanceof Response) return owned;
  if (!idSchema.safeParse(conversationId).success || !idSchema.safeParse(runId).success) return missing();
  const body = await readBoundedJson(request, 4096);
  if ("error" in body) return json({ error: body.error }, body.status);
  const parsed = applySchema.safeParse(body.value);
  if (!parsed.success) return json({ error: "Invalid confirmation." }, 400);
  const run = await deps.store.getRun(owned.caller.id, diagramId, conversationId, runId);
  if (!run) return missing();
  const { outcome, revision } = parsed.data;
  if (outcome === "validate") {
    if (owned.diagram.revision !== run.baseRevision || await diagramStamp(owned.diagram) !== run.baseStamp) {
      return json({ code: "stale", error: revisionConflict }, 409);
    }
    if (run.status !== "ready" || run.leaseUntil <= deps.now()) {
      return json({ code: "expired", error: "The assistant request expired. No changes were applied." }, 409);
    }
    return json({ validated: true });
  }
  if (outcome === "saved" && (run.status !== "saved" || revision != null)) {
    if (revision == null || revision <= run.baseRevision || owned.diagram.revision < revision ||
        await diagramStamp(owned.diagram) !== run.resultStamp) {
      return json({ error: "The saved revision could not be confirmed." }, 409);
    }
  }
  const result = await deps.store.gate(owned.caller.id, diagramId, () =>
    deps.store.confirmApply(owned.caller.id, runId, run.resultStamp ?? run.baseStamp, deps.now(), outcome));
  if (result === "missing") return missing();
  if (result === "conflict") return json({ error: "The assistant result cannot be confirmed." }, 409);
  if (outcome !== "applied") await deps.store.release(owned.caller.id, diagramId, runId);
  return json({ outcome, idempotent: result === "already" });
}
