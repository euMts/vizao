import type { AiRunMetrics } from "./orchestrator";
import type { DiagramCommand } from "@/modules/diagram/domain/commands";
import { nextHolders, withoutHolder, type Lease } from "./locks";

export type AiConversation = {
  id: string;
  diagramId: string;
  ownerId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type AiMessage = {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  runId?: string;
  sequence: number;
  status: "complete" | "cancelled" | "failed";
  createdAt: string;
};

export type AiClientOutcome = "applied" | "saved" | "rejected" | "stale" | "save-error" | "save-conflict";

export type AiRunStatus = AiClientOutcome | "running" | "ready" | "completed" | "cancelled" | "failed" | "interrupted";

export type AiRun = {
  id: string;
  conversationId: string;
  diagramId: string;
  ownerId: string;
  model: string;
  status: AiRunStatus;
  baseRevision: number;
  baseStamp: string;
  usage: { inputTokens: number; outputTokens: number };
  operations: DiagramCommand[];
  metrics?: AiRunMetrics;
  summary: string[];
  warnings?: true;
  error?: { code: string; message: string };
  idempotencyKey: string;
  leaseUntil: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  resultStamp?: string;
  appliedStamp?: string;
};

export type AiStore = {
  gate<T>(ownerId: string, diagramId: string, write: () => Promise<T>): Promise<T | "missing">;
  createConversation(input: { id: string; ownerId: string; diagramId: string; title: string; now: string }): Promise<AiConversation>;
  touchConversation(id: string, now: string, title?: string): Promise<void>;
  listConversations(ownerId: string, diagramId: string, limit: number, cursor?: string): Promise<{ conversations: AiConversation[]; nextCursor: string | null }>;
  getConversation(ownerId: string, diagramId: string, id: string): Promise<AiConversation | null>;
  deleteConversation(ownerId: string, diagramId: string, id: string): Promise<boolean>;
  appendMessage(message: AiMessage): Promise<AiMessage>;
  nextSequence(conversationId: string): Promise<number>;
  listMessages(conversationId: string, limit: number, before?: number): Promise<{ messages: AiMessage[]; nextCursor: number | null }>;
  expireRuns(now: string): Promise<void>;
  findByIdempotency(conversationId: string, key: string): Promise<AiRun | null>;
  insertRun(run: AiRun): Promise<"ok" | "duplicate">;
  finishRun(runId: string, now: string, patch: Pick<AiRun, "status" | "usage" | "operations" | "summary" | "text"> & Pick<AiRun, "error" | "resultStamp" | "metrics" | "warnings">): Promise<AiRun | null>;
  getRun(ownerId: string, diagramId: string, conversationId: string, runId: string): Promise<AiRun | null>;
  listRuns(conversationId: string): Promise<AiRun[]>;
  cancelRun(ownerId: string, diagramId: string, conversationId: string, runId: string, now: string): Promise<AiRun | null>;
  confirmApply(ownerId: string, runId: string, stamp: string, now: string, outcome?: AiClientOutcome): Promise<"applied" | "already" | "missing" | "conflict">;
  acquire(ownerId: string, diagramId: string, runId: string, leaseUntil: string, max: number, now: string): Promise<boolean>;
  release(ownerId: string, diagramId: string, runId: string): Promise<void>;
  purge(ownerId: string, diagramId: string): Promise<number>;
};

export function allowedOutcome(current: AiRunStatus, outcome: AiClientOutcome) {
  if (current === "ready") return true;
  if (current === "applied") return outcome === "saved" || outcome === "save-error" || outcome === "save-conflict";
  return (current === "save-error" || current === "save-conflict") && outcome === "saved";
}

type MemoryOptions = {
  exists(ownerId: string, diagramId: string): boolean | Promise<boolean>;
};

export function createMemoryAiStore({ exists }: MemoryOptions): AiStore {
  const conversations = new Map<string, AiConversation>();
  const messages = new Map<string, AiMessage>();
  const runs = new Map<string, AiRun>();
  const locks = new Map<string, { version: number; holders: Lease[] }>();
  const lockKey = (ownerId: string, diagramId: string) => `${ownerId}:${diagramId}`;

  const store: AiStore = {
    async gate(ownerId, diagramId, write) {
      if (!await exists(ownerId, diagramId)) return "missing";
      const value = await write();
      if (!await exists(ownerId, diagramId)) {
        await store.purge(ownerId, diagramId);
        return "missing";
      }
      return value;
    },
    async createConversation(input) {
      const conversation = {
        id: input.id, diagramId: input.diagramId, ownerId: input.ownerId, title: input.title,
        createdAt: input.now, updatedAt: input.now,
      };
      conversations.set(conversation.id, conversation);
      return conversation;
    },
    async touchConversation(id, now, title) {
      const conversation = conversations.get(id);
      if (!conversation) return;
      conversation.updatedAt = now;
      if (title && conversation.title === "New conversation") conversation.title = title;
    },
    async listConversations(ownerId, diagramId, limit, cursor) {
      const ordered = [...conversations.values()]
        .filter((item) => item.ownerId === ownerId && item.diagramId === diagramId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
      const start = cursor ? ordered.findIndex((item) => `${item.updatedAt}|${item.id}` === cursor) + 1 : 0;
      const slice = ordered.slice(Math.max(0, start), Math.max(0, start) + limit);
      const last = slice.at(-1);
      const next = last && start + slice.length < ordered.length ? `${last.updatedAt}|${last.id}` : null;
      return { conversations: slice, nextCursor: next };
    },
    async getConversation(ownerId, diagramId, id) {
      const conversation = conversations.get(id);
      return conversation && conversation.ownerId === ownerId && conversation.diagramId === diagramId ? conversation : null;
    },
    async deleteConversation(ownerId, diagramId, id) {
      const conversation = await store.getConversation(ownerId, diagramId, id);
      if (!conversation) return false;
      conversations.delete(id);
      for (const message of messages.values()) if (message.conversationId === id) messages.delete(message.id);
      for (const run of runs.values()) if (run.conversationId === id) runs.delete(run.id);
      return true;
    },
    async appendMessage(message) {
      messages.set(message.id, message);
      return message;
    },
    async nextSequence(conversationId) {
      const sequences = [...messages.values()].filter((item) => item.conversationId === conversationId).map((item) => item.sequence);
      return Math.max(0, ...sequences) + 1;
    },
    async listMessages(conversationId, limit, before) {
      const ordered = [...messages.values()].filter((item) => item.conversationId === conversationId).sort((a, b) => a.sequence - b.sequence);
      const eligible = before == null ? ordered : ordered.filter((item) => item.sequence < before);
      const slice = eligible.slice(Math.max(0, eligible.length - limit));
      const first = slice[0];
      return { messages: slice, nextCursor: first && ordered.some((item) => item.sequence < first.sequence) ? first.sequence : null };
    },
    async expireRuns(now) {
      for (const run of runs.values()) {
        if ((run.status === "running" || run.status === "ready") && run.leaseUntil <= now) {
          run.status = "interrupted";
          run.updatedAt = now;
          run.error = { code: "interrupted", message: "The assistant stopped before finishing." };
        }
      }
    },
    async findByIdempotency(conversationId, key) {
      return [...runs.values()].find((run) => run.conversationId === conversationId && run.idempotencyKey === key) ?? null;
    },
    async insertRun(run) {
      if (await store.findByIdempotency(run.conversationId, run.idempotencyKey)) return "duplicate";
      runs.set(run.id, run);
      return "ok";
    },
    async finishRun(runId, now, patch) {
      const run = runs.get(runId);
      if (!run || run.status !== "running") return null;
      Object.assign(run, patch, { updatedAt: now });
      return run;
    },
    async listRuns(conversationId) {
      return [...runs.values()].filter((run) => run.conversationId === conversationId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    async getRun(ownerId, diagramId, conversationId, runId) {
      const run = runs.get(runId);
      return run && run.ownerId === ownerId && run.diagramId === diagramId && run.conversationId === conversationId ? run : null;
    },
    async cancelRun(ownerId, diagramId, conversationId, runId, now) {
      const run = await store.getRun(ownerId, diagramId, conversationId, runId);
      if (!run) return null;
      if (run.status === "running" || run.status === "ready") {
        run.status = "cancelled";
        run.updatedAt = now;
      }
      return run;
    },
    async confirmApply(ownerId, runId, stamp, now, outcome = "applied") {
      const run = [...runs.values()].find((item) => item.id === runId && item.ownerId === ownerId);
      if (!run) return "missing";
      if (run.status === outcome) return run.appliedStamp === stamp ? "already" : "conflict";
      if (!allowedOutcome(run.status, outcome)) return "conflict";
      run.status = outcome;
      run.appliedStamp = stamp;
      run.updatedAt = now;
      return "applied";
    },
    async acquire(ownerId, diagramId, runId, leaseUntil, max, now) {
      const key = lockKey(ownerId, diagramId);
      const state = locks.get(key) ?? { version: 0, holders: [] };
      const decision = nextHolders(state.holders, now, { runId, leaseUntil }, max);
      locks.set(key, { version: state.version + 1, holders: decision.holders });
      return decision.acquired;
    },
    async release(ownerId, diagramId, runId) {
      const key = lockKey(ownerId, diagramId);
      const state = locks.get(key);
      if (!state) return;
      locks.set(key, { version: state.version + 1, holders: withoutHolder(state.holders, runId) });
    },
    async purge(ownerId, diagramId) {
      let removed = 0;
      for (const conversation of [...conversations.values()]) {
        if (conversation.ownerId !== ownerId || conversation.diagramId !== diagramId) continue;
        if (await store.deleteConversation(ownerId, diagramId, conversation.id)) removed += 1;
      }
      locks.delete(lockKey(ownerId, diagramId));
      return removed;
    },
  };
  return store;
}
