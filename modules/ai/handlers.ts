import { z } from "zod";
import { inputLimits } from "@/lib/input-limits";
import { diagramSchema, idSchema, type Diagram } from "@/modules/diagram/domain/schema";
import { json, pageLimit, readBoundedJson } from "./body";
import type { RunCanceller } from "./cancel";
import { publicAiStatus, type AiConfig } from "./config";
import { encodeSseEvent, type AiStreamEvent } from "./events";
import { runAssistant } from "./orchestrator";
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
  stamp: z.string().regex(/^[a-f0-9]{64}$/),
});

function denied() {
  return json({ error: "Access denied." }, 403);
}

function missing(error = "Not found.") {
  return json({ error }, 404);
}

function sse(produce: (send: (event: AiStreamEvent) => void) => Promise<void>) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async start(controller) {
      const send = (event: AiStreamEvent) => {
        try { controller.enqueue(encoder.encode(encodeSseEvent(event))); } catch { /* closed */ }
      };
      try {
        await produce(send);
      } catch {
        send({ type: "run.failed", runId: "", code: "failed", message: "The assistant stopped before finishing." });
      } finally {
        try { controller.close(); } catch { /* closed */ }
      }
    },
  }), {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

function publicRun(run: AiRun) {
  return {
    id: run.id,
    status: run.status,
    summary: run.summary,
    text: run.text,
    error: run.error ?? null,
    createdAt: run.createdAt,
  };
}

function replay(run: AiRun) {
  if (run.status === "running") return json({ error: "An assistant request is already running for this diagram.", runId: run.id }, 409);
  return sse(async (send) => {
    for (const event of replayEvents(run)) send(event);
  });
}

function replayEvents(run: AiRun): AiStreamEvent[] {
  if (run.status === "failed" || run.status === "interrupted") {
    return [{ type: "run.failed", runId: run.id, code: run.error?.code ?? run.status, message: run.error?.message ?? "The assistant stopped before finishing." }];
  }
  if (run.status === "cancelled") return [{ type: "run.cancelled", runId: run.id }];
  const events: AiStreamEvent[] = [];
  if (run.status === "ready") {
    events.push({
      type: "diagram.operations.ready",
      runId: run.id,
      diagramId: run.diagramId,
      baseRevision: run.baseRevision,
      baseStamp: run.baseStamp,
      operations: run.operations,
      summary: run.summary,
    });
  }
  events.push({ type: "run.completed", runId: run.id, text: run.text });
  return events;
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
  const runs = (await deps.store.listRuns(conversationId)).map(publicRun);
  return json({ conversation, ...messages, runs });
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
  const runId = deps.createId("run");
  const leaseUntil = new Date(Date.parse(now) + deps.config.requestTimeoutMs).toISOString();
  const acquired = await deps.store.acquire(owned.caller.id, diagramId, runId, leaseUntil, deps.config.maxConcurrentRuns, now);
  if (!acquired) return json({ error: "An assistant request is already running for this diagram." }, 429);
  let streaming = false;
  try {
    const selection = (parsed.data.selection ?? []).filter((id) => idSchema.safeParse(id).success && (
    snapshot.data.nodes.some((node) => node.id === id) || snapshot.data.edges.some((edge) => edge.id === id)
  ));
    const baseStamp = await diagramStamp(snapshot.data);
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
    const prior = history.messages.filter((message) => message.runId !== runId);
    streaming = true;
    const provider = deps.provider;
    return sse(async (send) => {
      const local = new AbortController();
      deps.canceller.register(runId, local);
      const signal = AbortSignal.any([request.signal, local.signal, AbortSignal.timeout(deps.config.requestTimeoutMs)]);
      try {
        send({ type: "run.started", runId, conversationId });
        const result = await runAssistant({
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
        });
        const finishedAt = deps.now();
        const status = result.status === "completed" && result.operations.length ? "ready" : result.status === "completed" ? "completed" : result.status;
        const saved = await deps.store.gate(owned.caller.id, diagramId, () => deps.store.finishRun(runId, finishedAt, {
          status,
          usage: result.usage,
          operations: status === "ready" ? result.operations : [],
          summary: status === "ready" ? result.summary : [],
          text: result.text,
          ...(result.error ? { error: result.error } : {}),
        }));
        if (saved === "missing" || !saved) {
          const current = await deps.store.getRun(owned.caller.id, diagramId, conversationId, runId);
          if (current?.status === "cancelled" || result.status === "cancelled") send({ type: "run.cancelled", runId });
          else send({ type: "run.failed", runId, code: "interrupted", message: "The assistant stopped before finishing." });
          return;
        }
        const sequence = await deps.store.nextSequence(conversationId);
        await deps.store.gate(owned.caller.id, diagramId, () => deps.store.appendMessage({
          id: deps.createId("msg"),
          conversationId,
          role: "assistant",
          content: result.text || result.error?.message || (result.status === "cancelled" ? "Stopped." : ""),
          runId,
          sequence,
          status: result.status === "completed" ? "complete" : result.status,
          createdAt: finishedAt,
        }));
        if (saved.status === "ready") {
          send({
            type: "diagram.operations.ready",
            runId,
            diagramId,
            baseRevision: saved.baseRevision,
            baseStamp: saved.baseStamp,
            operations: saved.operations,
            summary: saved.summary,
          });
        }
        if (saved.status === "failed") send({ type: "run.failed", runId, code: saved.error?.code ?? "failed", message: saved.error?.message ?? "The assistant stopped before finishing." });
        else if (saved.status === "cancelled") send({ type: "run.cancelled", runId });
        else send({ type: "run.completed", runId, text: saved.text });
      } finally {
        deps.canceller.forget(runId);
        await deps.store.release(owned.caller.id, diagramId, runId);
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
  if (run.status === "applied" || run.status === "ready") {
    return json({ error: "These changes were already prepared. Use undo to restore the diagram.", runId }, 409);
  }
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
  const result = await deps.store.gate(owned.caller.id, diagramId, () => deps.store.confirmApply(owned.caller.id, runId, parsed.data.stamp, deps.now()));
  if (result === "missing") return missing();
  if (result === "conflict") return json({ error: "The assistant result cannot be confirmed." }, 409);
  return json({ applied: true, idempotent: result === "already" });
}
