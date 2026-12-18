"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DiagramEditor } from "@/modules/diagram/editor/editor";
import type { ShapeAssetSources } from "@/modules/diagram/editor/shape-asset";
import type { Diagram } from "@/modules/diagram/domain/schema";

type SaveStatus =
  | { kind: "saved" | "pending" | "saving" }
  | { kind: "error"; message: string }
  | { kind: "conflict"; revision: number };

export function PersistedEditor({ initialDiagram, shapeAssets }: { initialDiagram: Diagram; shapeAssets: ShapeAssetSources }) {
  const revision = useRef(initialDiagram.revision);
  const pending = useRef<Diagram | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const assistantPause = useRef<symbol | null>(null);
  const blocked = useRef<"error" | "conflict" | null>(null);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [status, setStatus] = useState<SaveStatus>({ kind: "saved" });

  const save = useCallback(function flush(force = false): Promise<void> {
    if (inFlight.current) return inFlight.current;
    if (blocked.current || !pending.current || (assistantPause.current && !force)) return Promise.resolve();
    const snapshot = pending.current;
    const expected = revision.current;
    if (alive.current) setStatus({ kind: "saving" });

    async function write(snapshot: Diagram) {
      try {
        const response = await fetch(`/api/diagrams/${snapshot.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...snapshot, revision: expected }),
          signal: AbortSignal.timeout(15_000),
        });
        const result = await response.json();
        if (response.status === 409 && Number.isSafeInteger(result.revision)) {
          blocked.current = "conflict";
          if (alive.current) setStatus({ kind: "conflict", revision: result.revision });
        } else if (!response.ok || result.revision !== expected + 1) {
          throw new Error(typeof result.error === "string" ? result.error : "Could not save the diagram.");
        } else {
          revision.current = result.revision;
          if (pending.current === snapshot) {
            pending.current = null;
            if (alive.current) setStatus({ kind: "saved" });
          } else {
            if (alive.current) setStatus({ kind: "pending" });
            clearTimeout(timer.current);
            timer.current = setTimeout(() => void flush(), 450);
          }
        }
      } catch (error) {
        blocked.current = "error";
        if (alive.current) setStatus({ kind: "error", message: error instanceof Error ? error.message : "Could not save the diagram." });
      } finally {
        inFlight.current = null;
      }
    }
    inFlight.current = write(snapshot);
    return inFlight.current;
  }, []);

  const drain = useCallback(async () => {
    clearTimeout(timer.current);
    while (!blocked.current && (pending.current || inFlight.current)) await save(true);
    return blocked.current ? null : revision.current;
  }, [save]);

  async function prepareAssistant(signal: AbortSignal) {
    const pause = Symbol();
    assistantPause.current = pause;
    const release = () => {
      if (assistantPause.current !== pause) return;
      assistantPause.current = null;
      signal.removeEventListener("abort", release);
      void save();
    };
    signal.addEventListener("abort", release, { once: true });
    try {
      const expected = await drain();
      signal.throwIfAborted();
      if (expected === null) throw new Error("Resolve the pending save before retrying the assistant.");
      return { revision: expected, release, save: drain, saveFailure: () => blocked.current };
    } catch (error) {
      release();
      throw error;
    }
  }

  const onChange = useCallback((diagram: Diagram) => {
    pending.current = diagram;
    if (blocked.current) return;
    if (!inFlight.current) setStatus({ kind: "pending" });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 450);
  }, [save]);

  useEffect(() => {
    alive.current = true;
    const preventLoss = (event: BeforeUnloadEvent) => {
      if (pending.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", preventLoss);
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      void drain();
      window.removeEventListener("beforeunload", preventLoss);
    };
  }, [drain]);

  function retry() {
    if (status.kind === "conflict") {
      if (!window.confirm("Replace the saved diagram with your edits from this tab?")) return;
      revision.current = status.revision;
    }
    blocked.current = null;
    void save();
  }

  const message = {
    saved: "Saved",
    pending: "Unsaved changes",
    saving: "Saving…",
    error: status.kind === "error" ? status.message : "",
    conflict: "A newer revision is saved. Your edits are still in this tab.",
  }[status.kind];
  return (
    <DiagramEditor initialDiagram={initialDiagram} shapeAssets={shapeAssets} onChange={onChange} prepareAssistant={prepareAssistant} flushBeforeLeaving={async () => await drain() !== null} saveStatus={status.kind} status={
      <div className="diagram-save" data-status={status.kind}>
        <span role="status">{message}</span>
        {status.kind === "error" && <button onClick={retry}>Retry</button>}
        {status.kind === "conflict" && <button onClick={retry}>Replace saved version</button>}
      </div>
    } />
  );
}
