"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useStore } from "zustand";
import { inputLimits } from "@/lib/input-limits";
import type { AiStreamEvent } from "@/modules/ai/events";
import { markdownBlocks, type MarkdownPart } from "@/modules/ai/markdown";
import { diagramStamp } from "@/modules/ai/stamp";
import type { EditorStore } from "./store";
import { Icon } from "./property-controls";

type PublicStatus = { available: boolean; provider: "openai" | "simulated" | null; model: string | null; reason: string | null };
type Conversation = { id: string; title: string; updatedAt: string };
type ChatMessage = { id: string; role: "user" | "assistant"; content: string; runId?: string };
type RunSummary = { id: string; status: string; summary: string[]; error: { message: string } | null };
type SaveStatus = "saved" | "pending" | "saving" | "error" | "conflict";

const saveLabels: Record<SaveStatus, string> = {
  saved: "Saved",
  pending: "Unsaved changes",
  saving: "Saving…",
  error: "Could not save",
  conflict: "A newer revision is saved",
};

function textOf(parts: MarkdownPart[]) {
  return parts.map((part, index) => {
    if (part.type === "code") return <code key={index}>{part.text}</code>;
    if (part.type === "strong") return <strong key={index}>{part.text}</strong>;
    return <span key={index}>{part.text}</span>;
  });
}

function Markdown({ source }: { source: string }) {
  return (
    <>
      {markdownBlocks(source).map((block, index) => {
        if (block.type === "code") return <pre key={index}><code>{block.text}</code></pre>;
        if (block.type === "list") return <ul key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}>{textOf(item)}</li>)}</ul>;
        return <p key={index}>{textOf(block.parts)}</p>;
      })}
    </>
  );
}

async function readJson(response: Response) {
  const body = await response.json() as { error?: string; runId?: string };
  if (!response.ok) throw new Error(body.error || "The assistant could not complete that request.");
  return body;
}

export function AssistantPanel({ id, open, onClose, store, saveStatus }: {
  id: string;
  open: boolean;
  onClose: () => void;
  store: EditorStore;
  saveStatus: SaveStatus;
}) {
  const diagram = useStore(store, (state) => state.diagram);
  const selection = useStore(store, (state) => state.selection);
  const canUndoAi = useStore(store, (state) => state.canUndoAi);
  const [status, setStatus] = useState<PublicStatus | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tools, setTools] = useState<string[]>([]);
  const [latestSummary, setLatestSummary] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);
  const [width, setWidth] = useState(340);
  const [cursor, setCursor] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const currentRun = useRef<string | null>(null);
  const activeConversationRef = useRef<string | null>(null);
  const applied = useRef(new Set<string>());
  const session = useRef(0);
  const composer = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const deleteTitle = useId();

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
    if (!open) return;
    const controller = new AbortController();
    void fetch(`/api/diagrams/${diagram.id}/conversations`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return;
      const body = await response.json() as { conversations: Conversation[]; nextCursor: string | null };
      setConversations(body.conversations);
      setCursor(body.nextCursor);
      setConversationId((current) => current && body.conversations.some((item) => item.id === current) ? current : body.conversations[0]?.id ?? null);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [open, diagram.id]);

  useEffect(() => {
    if (!open || !conversationId) return;
    const controller = new AbortController();
    void fetch(`/api/diagrams/${diagram.id}/conversations/${conversationId}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return;
      const body = await response.json() as { messages: ChatMessage[]; runs: RunSummary[] };
      setMessages(body.messages);
      setRuns(body.runs);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [open, diagram.id, conversationId]);

  useEffect(() => {
    if (!open) return;
    composer.current?.focus();
    return () => {
      session.current += 1;
      abortRef.current?.abort();
    };
  }, [open, diagram.id]);

  useEffect(() => {
    if (pendingDelete) dialog.current?.showModal();
  }, [pendingDelete]);

  async function createConversation() {
    const response = await fetch(`/api/diagrams/${diagram.id}/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const body = await readJson(response) as unknown as Conversation;
    setConversations((current) => [body, ...current]);
    setConversationId(body.id);
    setMessages([]);
    setRuns([]);
    setHistoryOpen(false);
    return body.id;
  }

  async function applyReady(event: Extract<AiStreamEvent, { type: "diagram.operations.ready" }>, generation: number, activeConversation: string) {
    if (generation !== session.current || event.diagramId !== store.getState().diagram.id || applied.current.has(event.runId)) return;
    applied.current.add(event.runId);
    const result = await store.getState().applyAssistant(event);
    if (generation !== session.current || store.getState().diagram.id !== event.diagramId) return;
    if (result === "stale" || result === "foreign") {
      setNotice("The diagram changed before these edits could be applied. Nothing was changed.");
      return;
    }
    if (result === "invalid") {
      setNotice("The assistant result did not match this diagram, so nothing was changed.");
      return;
    }
    if (result !== "applied") return;
    setLatestSummary(event.summary);
    const stamp = await diagramStamp(store.getState().diagram);
    await fetch(`/api/diagrams/${event.diagramId}/conversations/${activeConversation}/runs/${event.runId}/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stamp }),
    }).catch(() => undefined);
    setRuns((current) => current.map((run) => run.id === event.runId ? { ...run, summary: event.summary, status: "applied" } : run));
  }

  async function send() {
    const content = draft.trim();
    if (!content || busy || !status?.available) return;
    if (store.getState().textEdit) {
      setNotice("Finish editing the label before asking the assistant.");
      return;
    }
    const generation = session.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setNotice(null);
    setTools([]);
    setLatestSummary([]);
    setDraft("");
    let activeConversation = conversationId;
    try {
      activeConversation ??= await createConversation();
      activeConversationRef.current = activeConversation;
      const snapshot = store.getState().diagram;
      const response = await fetch(`/api/diagrams/${snapshot.id}/conversations/${activeConversation}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          snapshot,
          selection: [...store.getState().selection],
          idempotencyKey: crypto.randomUUID().replaceAll("-", "").slice(0, 32),
        }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error || "The assistant could not complete that request.");
      }
      const userMessageId = crypto.randomUUID();
      const assistantMessageId = crypto.randomUUID();
      setMessages((current) => [...current, { id: userMessageId, role: "user", content }]);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistant = "";
      while (!controller.signal.aborted && generation === session.current) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const pieces = buffer.split("\n\n");
        buffer = pieces.pop() ?? "";
        for (const piece of pieces) {
          const data = piece.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
          if (!data) continue;
          const event = JSON.parse(data) as AiStreamEvent;
          if (event.type === "run.started") currentRun.current = event.runId;
          else if (event.type === "message.delta") {
            assistant += event.text;
            setMessages((current) => {
              const next = current.filter((item) => item.id !== assistantMessageId);
              return [...next, { id: assistantMessageId, role: "assistant", content: assistant }];
            });
          } else if (event.type === "tool.started") setTools((current) => [...current, event.name]);
          else if (event.type === "tool.failed") setNotice(event.message);
          else if (event.type === "diagram.operations.ready") await applyReady(event, generation, activeConversation);
          else if (event.type === "run.completed") setMessages((current) => current.map((item) => item.id === assistantMessageId ? { ...item, content: event.text || item.content, runId: event.runId } : item));
          else if (event.type === "run.failed") setNotice(event.message);
          else if (event.type === "run.cancelled") setNotice("Stopped before the diagram changed.");
        }
      }
    } catch (error) {
      if (generation !== session.current) return;
      const stopped = error instanceof DOMException && error.name === "AbortError";
      if (stopped && !applied.current.has(currentRun.current ?? "")) setNotice("Stopped before the diagram changed.");
      else if (!stopped) setNotice(error instanceof Error ? error.message : "The assistant could not complete that request.");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (generation === session.current) setBusy(false);
    }
  }

  function stop() {
    abortRef.current?.abort();
    const active = activeConversationRef.current ?? conversationId;
    if (active && currentRun.current) {
      void fetch(`/api/diagrams/${diagram.id}/conversations/${active}/runs/${currentRun.current}/cancel`, { method: "POST" }).catch(() => undefined);
    }
  }

  async function removeConversation() {
    if (!conversationId) return;
    const response = await fetch(`/api/diagrams/${diagram.id}/conversations/${conversationId}`, { method: "DELETE" });
    if (!response.ok) {
      setNotice("Could not delete the conversation.");
      return;
    }
    const remaining = conversations.filter((item) => item.id !== conversationId);
    setConversations(remaining);
    setConversationId(remaining[0]?.id ?? null);
    setMessages([]);
    setPendingDelete(false);
  }

  const visibleMessages = conversationId ? messages : [];
  const activeRun = runs.find((run) => visibleMessages.some((message) => message.runId === run.id));
  const summary = latestSummary.length ? latestSummary : activeRun?.summary ?? [];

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
        <button type="button" aria-label="New conversation" onClick={() => void createConversation()}><Icon name="plus" /></button>
        <button type="button" aria-label="Conversation history" aria-expanded={historyOpen} onClick={() => setHistoryOpen((value) => !value)}><Icon name="layers" /></button>
        <button type="button" aria-label="Delete conversation" disabled={!conversationId} onClick={() => setPendingDelete(true)}><Icon name="trash" /></button>
        <button type="button" aria-label="Close assistant" onClick={onClose}><Icon name="close" /></button>
      </header>
      <p className="diagram-ai-context">{diagram.name} · {selection.size} selected</p>
      {status?.provider === "openai" && <p className="diagram-ai-disclosure">Messages and the relevant diagram context are sent to OpenAI.</p>}
      {status && !status.available && <p className="diagram-ai-notice" role="status">{status.reason}</p>}
      {historyOpen && (
        <div className="diagram-ai-history">
          {conversations.length === 0 && <p>No conversations yet.</p>}
          {conversations.map((conversation) => (
            <button type="button" key={conversation.id} aria-current={conversation.id === conversationId} onClick={() => { setMessages([]); setRuns([]); setConversationId(conversation.id); setHistoryOpen(false); }}>
              {conversation.title}
            </button>
          ))}
          {cursor && <button type="button" onClick={() => void fetch(`/api/diagrams/${diagram.id}/conversations?cursor=${encodeURIComponent(cursor)}`).then((response) => response.json()).then((body: { conversations: Conversation[]; nextCursor: string | null }) => {
            setConversations((current) => [...current, ...body.conversations]);
            setCursor(body.nextCursor);
          })}>Older conversations</button>}
        </div>
      )}
      <div className="diagram-ai-log" role="log" aria-live="polite" aria-relevant="additions">
        {visibleMessages.length === 0 && <p className="diagram-ai-empty">Ask for an explanation or a change. The assistant reads the diagram structure, not a screenshot.</p>}
        {visibleMessages.map((message) => (
          <article key={message.id} className="diagram-ai-message" data-role={message.role}>
            {message.role === "assistant" ? <Markdown source={message.content} /> : <p>{message.content}</p>}
          </article>
        ))}
        {tools.length > 0 && <p className="diagram-ai-tools">{tools.at(-1)?.replaceAll("_", " ")}</p>}
      </div>
      {summary.length > 0 && (
        <div className="diagram-ai-summary">
          {summary.map((line) => <p key={line}>{line}</p>)}
          <p>{saveLabels[saveStatus]}</p>
          {canUndoAi && <button type="button" onClick={() => store.getState().undoAssistant()}>Undo assistant changes</button>}
        </div>
      )}
      {notice && <p className="diagram-ai-notice" role="alert">{notice}</p>}
      <form className="diagram-ai-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea ref={composer} aria-label="Message the assistant" value={draft} maxLength={inputLimits.aiMessage.maxLength}
          disabled={!status?.available} placeholder={status?.available ? "Describe a change or ask about this diagram" : "Assistant unavailable"}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }} />
        {busy ? <button type="button" onClick={stop}>Stop</button> : <button type="submit" className="diagram-primary" disabled={!status?.available || !draft.trim()}>Send</button>}
      </form>
      {pendingDelete && (
        <dialog ref={dialog} className="diagram-ai-dialog" role="dialog" aria-labelledby={deleteTitle} onClose={() => setPendingDelete(false)}>
          <h2 id={deleteTitle}>Delete conversation</h2>
          <p>Delete this conversation? The diagram stays as it is.</p>
          <div>
            <button type="button" onClick={() => { dialog.current?.close(); setPendingDelete(false); }}>Cancel</button>
            <button type="button" onClick={() => void removeConversation()}>Delete</button>
          </div>
        </dialog>
      )}
    </aside>
  );
}
