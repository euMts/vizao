"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useStore } from "zustand";
import { DeleteDialog } from "@/app/components/delete-dialog";
import { executionCancelled, executionTimeout, revisionConflict, outcomeTone, type AiRunResult } from "@/modules/ai/result";
import { inputLimits } from "@/lib/input-limits";
import type { AiStreamEvent } from "@/modules/ai/events";
import { AssistantMarkdown } from "@/modules/ai/markdown";
import type { AiClientOutcome, AiRunStatus } from "@/modules/ai/store";
import type { EditorStore } from "./store";
import { assistantWorkingTitle, IconButton } from "./property-controls";

type PublicStatus = { available: boolean; provider: "openai" | "simulated" | null; model: string | null; reason: string | null };
type Conversation = { id: string; title: string; updatedAt: string };
type ChatMessage = { id: string; role: "user" | "assistant"; content: string; runId?: string };
type RunSummary = AiRunResult;
type SaveStatus = "saved" | "pending" | "saving" | "error" | "conflict";

const runLabels: Record<AiRunStatus, string> = {
  running: "Assistant running…",
  ready: "Validated. Awaiting application.",
  applied: "Changes applied. Saving diagram...",
  saved: "Changes saved.",
  completed: "No diagram changes",
  cancelled: executionCancelled,
  rejected: "Rejected. No assistant changes were applied.",
  stale: revisionConflict,
  failed: "Failed. No assistant changes were applied.",
  interrupted: "The application could not confirm the result.",
  "save-error": "Changes applied locally, but could not be saved.",
  "save-conflict": "Changes were applied locally, but could not be saved because the diagram was modified elsewhere.",
};

function AssistantOutcome({ run, undoable, onUndo }: { run: RunSummary; undoable: boolean; onUndo: () => void }) {
  const statusLine = run.error?.message ?? (run.status === "completed" && run.text ? null : runLabels[run.status]);
  if (!statusLine && !run.summary.length && !undoable) return null;
  return (
    <div className="diagram-ai-summary" data-tone={outcomeTone(run)} data-status={run.status}>
      {statusLine && <p>{statusLine}</p>}
      {run.summary.map((line) => <p key={line}>{line}</p>)}
      {undoable && ["applied", "saved", "save-error", "save-conflict"].includes(run.status) && <button type="button" onClick={onUndo}>Undo assistant changes</button>}
    </div>
  );
}

class AssistantRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

async function readJson(response: Response) {
  const body = await response.json() as { error?: string; code?: string };
  if (!response.ok) throw new AssistantRequestError(body.error || "The assistant could not complete that request.", body.code);
  return body;
}

export function AssistantPanel({ id, open, onClose, store, saveStatus, prepareAssistant, cancelAssistantRef }: {
  id: string;
  open: boolean;
  onClose: () => void;
  store: EditorStore;
  saveStatus: SaveStatus;
  prepareAssistant: (signal: AbortSignal) => Promise<{ revision: number; release: () => void; save: () => Promise<number | null>; saveFailure: () => "error" | "conflict" | null }>;
  cancelAssistantRef: RefObject<(() => void) | null>;
}) {
  const diagram = useStore(store, (state) => state.diagram);
  const selection = useStore(store, (state) => state.selection);
  const undoableRunId = useStore(store, (state) => state.undoableRunId);
  const assistantRunning = useStore(store, (state) => state.assistantRunning);
  const [status, setStatus] = useState<PublicStatus | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Conversation | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [width, setWidth] = useState(340);
  const [cursor, setCursor] = useState<string | null>(null);
  const activeRun = useRef<{ controller: AbortController; runId?: string; conversationId?: string; committed: boolean } | null>(null);
  const mounted = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const historyId = useId();

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetch("/api/ai/status", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) {
        setStatus({ available: false, provider: null, model: null, reason: "The assistant is not available." });
        return;
      }
      setStatus(await response.json() as PublicStatus);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [open, diagram.id]);

  useEffect(() => {
    if (!open || busy) return;
    const controller = new AbortController();
    void fetch(`/api/diagrams/${diagram.id}/conversations`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return;
      const body = await response.json() as { conversations: Conversation[]; nextCursor: string | null };
      setConversations(body.conversations);
      setCursor(body.nextCursor);
      setConversationId((current) => current && body.conversations.some((item) => item.id === current) ? current : body.conversations[0]?.id ?? null);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [open, diagram.id, busy]);

  useEffect(() => {
    if (!open || !conversationId || busy) return;
    const controller = new AbortController();
    void fetch(`/api/diagrams/${diagram.id}/conversations/${conversationId}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return;
      const body = await response.json() as { messages: ChatMessage[]; runs: RunSummary[] };
      setMessages(body.messages);
      setRuns((current) => body.runs.map((run) => {
        const local = current.find(({ id }) => id === run.id);
        return run.status === "applied" && local?.error?.code === "history" ? local : run;
      }));
    }).catch(() => undefined);
    return () => controller.abort();
  }, [open, diagram.id, conversationId, busy, saveStatus]);

  useEffect(() => {
    if (!open) return;
    composer.current?.focus();
  }, [open, diagram.id]);

  useLayoutEffect(() => {
    mounted.current = true;
    function cancel() {
      const run = activeRun.current;
      if (!run || run.committed) return;
      run.controller.abort();
      if (run.conversationId && run.runId) {
        void fetch(`/api/diagrams/${diagram.id}/conversations/${run.conversationId}/runs/${run.runId}/cancel`, {
          method: "POST", keepalive: true,
        }).catch(() => undefined);
      }
    }
    cancelAssistantRef.current = cancel;
    return () => {
      mounted.current = false;
      cancel();
      cancelAssistantRef.current = null;
    };
  }, [diagram.id, cancelAssistantRef]);

  async function createConversation(signal?: AbortSignal) {
    const response = await fetch(`/api/diagrams/${diagram.id}/conversations`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const body = await readJson(response) as unknown as Conversation;
    signal?.throwIfAborted();
    setConversations((current) => [body, ...current]);
    setConversationId(body.id);
    setMessages([]);
    setRuns([]);
    setHistoryOpen(false);
    return body.id;
  }

  async function send() {
    const content = draft.trim();
    if (!content || activeRun.current || !status?.available) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(inputLimits.aiTimeoutMs.max + 60_000)]);
    const execution = store.beginAssistant(signal);
    if (!execution) return;
    const run: { controller: AbortController; runId?: string; conversationId?: string; committed: boolean } = { controller, committed: false };
    activeRun.current = run;
    setBusy(true);
    setNotice(null);
    setNeedsReload(false);
    setDraft("");
    let persistence: Awaited<ReturnType<typeof prepareAssistant>> | undefined;
    let result: RunSummary | undefined;
    const assistantMessageId = crypto.randomUUID();
    const userMessageId = crypto.randomUUID();

    function publish(next: RunSummary) {
      result = next;
      if (!mounted.current) return;
      setRuns((current) => [...current.filter(({ id }) => id !== next.id), next]);
      setMessages((current) => current.some((item) => item.role === "assistant" && item.runId === next.id) ? current : [
        ...current, { id: assistantMessageId, role: "assistant", content: "", runId: next.id },
      ]);
    }
    try {
      persistence = await prepareAssistant(signal);
      const snapshot = { ...execution.snapshot, revision: persistence.revision };
      const activeConversation = conversationId ?? await createConversation(signal);
      run.conversationId = activeConversation;
      signal.throwIfAborted();
      const endpoint = `/api/diagrams/${snapshot.id}/conversations/${activeConversation}`;
      const response = await fetch(`${endpoint}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content, snapshot, selection: execution.selection,
          idempotencyKey: crypto.randomUUID().replaceAll("-", "").slice(0, 32),
        }),
        signal,
      });
      if (!response.ok) await readJson(response);
      if (!response.body) throw new Error("The assistant connection closed.");
      setMessages((current) => [...current, { id: userMessageId, role: "user", content }]);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let completed = false;
      try {
        while (!completed) {
          const chunk = await reader.read();
          signal.throwIfAborted();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const pieces = buffer.split("\n\n");
          buffer = pieces.pop() ?? "";
          for (const piece of pieces) {
            signal.throwIfAborted();
            const data = piece.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
            if (!data) continue;
            const event = JSON.parse(data) as AiStreamEvent;
            if (event.type === "run.started") {
              run.runId = event.runId;
              setMessages((current) => current.map((message) => message.id === userMessageId ? { ...message, runId: event.runId } : message));
            } else if (event.type === "assistant.text.delta" && event.runId === run.runId && !result) {
              const { runId, text } = event;
              setMessages((current) => current.some((item) => item.id === assistantMessageId)
                ? current.map((item) => item.id === assistantMessageId ? { ...item, content: item.content + text } : item)
                : [...current, { id: assistantMessageId, role: "assistant", runId, content: text }]);
            } else if (event.type === "diagram.operations.ready" && !result) {
              if (event.runId !== run.runId || event.diagramId !== snapshot.id || event.baseRevision !== snapshot.revision) {
                throw new Error("The assistant result belongs to a different request.");
              }
              const report = async (outcome: AiClientOutcome | "validate", revision?: number) => {
                const response = await fetch(`${endpoint}/runs/${event.runId}/apply`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ outcome, revision }),
                  signal: outcome === "validate" ? signal : AbortSignal.timeout(15_000),
                });
                await readJson(response);
              };
              const readyRunId = event.runId;
              const warnings = event.warnings;
              function show(outcome: AiRunStatus, summary: string[] = [], error: AiRunResult["error"] = null) {
                publish({ id: readyRunId, status: outcome, summary, error, ...(warnings && { warnings }) });
              }
              show("ready");
              let applied;
              try {
                await report("validate");
                applied = await execution.commit(event);
              } catch (error) {
                if (signal.aborted) throw error;
                const outcome = error instanceof AssistantRequestError && error.code === "stale" ? "stale" : "rejected";
                const message = error instanceof Error ? error.message : runLabels[outcome];
                show(outcome, [], { code: outcome, message });
                if (outcome === "stale") setNeedsReload(true);
                await report(outcome).catch(() => undefined);
                continue;
              }
              if (!applied.ok || !applied.changed) {
                show("rejected", [], { code: "invalid-batch", message: "The editor could not verify the assistant’s change batch. No changes were applied." });
                await report("rejected").catch(() => undefined);
                continue;
              }
              run.committed = true;
              show("applied", event.summary);
              const reported = report("applied").catch(() => undefined);
              const saved = await persistence.save();
              await reported;
              if (saved === null) {
                const outcome = persistence.saveFailure() === "conflict" ? "save-conflict" : "save-error";
                show(outcome, event.summary);
                await report(outcome).catch(() => undefined);
              } else {
                try {
                  await report("saved", saved);
                  show("saved", event.summary);
                } catch {
                  show("saved", event.summary, { code: "history", message: "Changes saved. The conversation update could not be confirmed." });
                }
              }
            } else if (event.type === "run.finished") {
              completed = true;
              if (result && result.status !== "ready") continue;
              const next = { ...event.result, id: event.result.id || run.runId || assistantMessageId };
              publish(next);
              if (next.status === "stale" || next.error?.code === "stale") setNeedsReload(true);
            }
          }
        }
      } finally {
        void reader.cancel().catch(() => undefined);
      }
      if (!completed && !run.committed) throw new Error("The assistant connection closed before any changes were applied.");
    } catch (error) {
      if (!mounted.current) return;
      if (!run.committed) {
        const conflict = error instanceof AssistantRequestError && error.code === "stale";
        const timeout = signal.aborted && !controller.signal.aborted;
        const status = controller.signal.aborted ? "cancelled" : conflict ? "stale" : "failed";
        const message = status === "cancelled" ? executionCancelled : timeout ? executionTimeout
          : error instanceof Error ? error.message : "The assistant could not complete that request.";
        if (run.runId || status === "cancelled" || timeout) {
          publish({ id: run.runId || assistantMessageId, status, summary: [], error: { code: timeout ? "timeout" : status, message } });
        } else setNotice(message);
        if (conflict) setNeedsReload(true);
      }
      if (!run.runId && !run.committed && !controller.signal.aborted) setDraft(content);
    } finally {
      persistence?.release();
      execution.release();
      if (activeRun.current === run) activeRun.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  function confirmDelete(conversation: Conversation) {
    setDeleteError(null);
    setPendingDelete(conversation);
  }

  async function removeConversation() {
    if (!pendingDelete || deleting || activeRun.current) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(`/api/diagrams/${diagram.id}/conversations/${pendingDelete.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not delete the conversation.");
      const remaining = conversations.filter((item) => item.id !== pendingDelete.id);
      setConversations(remaining);
      if (conversationId === pendingDelete.id) {
        setConversationId(remaining[0]?.id ?? null);
        setMessages([]);
        setRuns([]);
      }
      setPendingDelete(null);
    } catch {
      setDeleteError("Could not delete the conversation. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  const currentConversation = conversations.find((item) => item.id === conversationId);
  const visibleMessages = conversationId ? messages : [];
  const resultById = new Map(runs.map((run) => [run.id, run]));

  if (!open) return null;
  return (
    <aside id={id} className="diagram-ai-panel" style={{ "--ai-panel-width": `${width}px` } as CSSProperties} aria-label="Assistant">
      <button type="button" className="diagram-ai-resizer" aria-label="Resize assistant" onPointerDown={(event) => {
        const handle = event.currentTarget;
        const startX = event.clientX;
        const startWidth = width;
        handle.setPointerCapture(event.pointerId);
        const move = (pointer: PointerEvent) => setWidth(Math.min(520, Math.max(280, startWidth + startX - pointer.clientX)));
        const end = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", end);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end);
      }} />
      <header className="diagram-ai-header">
        <h2>Assistant</h2>
        <IconButton label="New conversation" icon="plus" disabled={busy} onClick={() => void createConversation().catch(() => setNotice("Could not create a conversation."))} />
        <IconButton label="Conversation history" icon="history" disabled={busy} expanded={historyOpen} controls={historyOpen ? historyId : undefined} onClick={() => setHistoryOpen((value) => !value)} />
        <IconButton label="Delete conversation" icon="trash" disabled={busy || !currentConversation} onClick={() => currentConversation && confirmDelete(currentConversation)} />
        <IconButton label="Close assistant" icon="close" onClick={onClose} />
      </header>
      <p className="diagram-ai-context">{diagram.name} · {selection.size} selected</p>
      {status?.provider === "openai" && <p className="diagram-ai-disclosure">Messages and the relevant diagram context are sent to OpenAI.</p>}
      {status && !status.available && <p className="diagram-ai-notice" role="status">{status.reason}</p>}
      {historyOpen && (
        <div id={historyId} className="diagram-ai-history">
          <h3>Conversation history</h3>
          {conversations.length === 0 && <p>No conversations yet.</p>}
          {conversations.map((conversation) => (
            <div className="diagram-ai-history-row" key={conversation.id}>
              <button type="button" title={conversation.title} disabled={busy} aria-current={conversation.id === conversationId} onClick={() => { setMessages([]); setRuns([]); setConversationId(conversation.id); setHistoryOpen(false); }}>
                {conversation.title}
              </button>
              <IconButton label={`Delete conversation: ${conversation.title}`} icon="trash" disabled={busy} onClick={() => confirmDelete(conversation)} />
            </div>
          ))}
          {cursor && <button type="button" onClick={() => void fetch(`/api/diagrams/${diagram.id}/conversations?cursor=${encodeURIComponent(cursor)}`).then((response) => response.json()).then((body: { conversations: Conversation[]; nextCursor: string | null }) => {
            setConversations((current) => [...current, ...body.conversations]);
            setCursor(body.nextCursor);
          })}>Older conversations</button>}
        </div>
      )}
      <div className="diagram-ai-log" role="log" aria-live="polite" aria-relevant="additions">
        {visibleMessages.length === 0 && <p className="diagram-ai-empty">Ask for an explanation or a change. The assistant reads the diagram structure, not a screenshot.</p>}
        {visibleMessages.map((message) => {
          const run = message.role === "assistant" && message.runId ? resultById.get(message.runId) : undefined;
          return (
            <article key={message.id} className="diagram-ai-message" data-role={message.role}>
              {message.role === "assistant"
                ? (run ? run.text : message.content) && <AssistantMarkdown source={(run ? run.text : message.content)!} />
                : <p>{message.content}</p>}
              {run && <AssistantOutcome run={run} undoable={run.id === undoableRunId && !busy} onUndo={() => store.getState().undoAssistant(run.id)} />}
            </article>
          );
        })}
      </div>
      {notice && <p className="diagram-ai-notice" role="alert">{notice}</p>}
      {needsReload && !busy && <button type="button" onClick={() => window.location.reload()}>Reload diagram</button>}
      {assistantRunning && (
        <p className="diagram-ai-running" role="status">
          <span className="diagram-ai-working-spinner" aria-hidden="true" />
          {assistantWorkingTitle}
        </p>
      )}
      <form className="diagram-ai-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea ref={composer} aria-label="Message the assistant" value={draft} maxLength={inputLimits.aiMessage.maxLength}
          disabled={busy || !status?.available} placeholder={status?.available ? "Describe a change or ask about this diagram" : "Assistant unavailable"}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }} />
        {busy ? <button type="button" onClick={() => {
          if (activeRun.current?.committed) setNotice("Changes were applied locally. You can undo them when saving finishes.");
          else cancelAssistantRef.current?.();
        }}>Stop</button> : <button type="submit" className="diagram-primary" disabled={!status?.available || !draft.trim()}>Send</button>}
      </form>
      <DeleteDialog open={pendingDelete !== null} title="Delete conversation" deleting={deleting} error={deleteError}
        onCancel={() => setPendingDelete(null)} onConfirm={() => void removeConversation()}>
        Delete “{pendingDelete?.title}”? The diagram stays as it is.
      </DeleteDialog>
    </aside>
  );
}
