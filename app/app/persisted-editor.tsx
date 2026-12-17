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
  const inFlight = useRef(false);
  const blocked = useRef(false);
  const alive = useRef(true);
  const request = useRef<AbortController | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [status, setStatus] = useState<SaveStatus>({ kind: "saved" });

  const save = useCallback(async function flush() {
    if (!alive.current || inFlight.current || blocked.current || !pending.current) return;
    const snapshot = pending.current;
    const expected = revision.current;
    const controller = new AbortController();
    request.current = controller;
    inFlight.current = true;
    setStatus({ kind: "saving" });

    try {
      const response = await fetch(`/api/diagrams/${snapshot.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...snapshot, revision: expected }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      const result = await response.json();
      if (!alive.current) return;
      if (response.status === 409 && Number.isSafeInteger(result.revision)) {
        blocked.current = true;
        setStatus({ kind: "conflict", revision: result.revision });
      } else if (!response.ok || result.revision !== expected + 1) {
        throw new Error(typeof result.error === "string" ? result.error : "Could not save the diagram.");
      } else {
        revision.current = result.revision;
        if (pending.current === snapshot) {
          pending.current = null;
          setStatus({ kind: "saved" });
        } else {
          setStatus({ kind: "pending" });
          clearTimeout(timer.current);
          timer.current = setTimeout(flush, 450);
        }
      }
    } catch (error) {
      if (!alive.current || (error instanceof DOMException && error.name === "AbortError")) return;
      blocked.current = true;
      setStatus({ kind: "error", message: error instanceof Error ? error.message : "Could not save the diagram." });
    } finally {
      inFlight.current = false;
      if (request.current === controller) request.current = undefined;
    }
  }, []);

  const onChange = useCallback((diagram: Diagram) => {
    pending.current = diagram;
    if (blocked.current) return;
    if (!inFlight.current) setStatus({ kind: "pending" });
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 450);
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
      request.current?.abort();
      const snapshot = pending.current;
      if (snapshot && !blocked.current) {
        void fetch(`/api/diagrams/${snapshot.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...snapshot, revision: revision.current }),
          keepalive: true,
        }).catch(() => undefined);
      }
      window.removeEventListener("beforeunload", preventLoss);
    };
  }, []);

  function retry() {
    if (status.kind === "conflict") {
      if (!window.confirm("Replace the saved diagram with your edits from this tab?")) return;
      revision.current = status.revision;
    }
    blocked.current = false;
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
    <DiagramEditor initialDiagram={initialDiagram} shapeAssets={shapeAssets} onChange={onChange} saveStatus={status.kind} status={
      <div className="diagram-save" data-status={status.kind}>
        <span role="status">{message}</span>
        {status.kind === "error" && <button onClick={retry}>Retry</button>}
        {status.kind === "conflict" && <button onClick={retry}>Replace saved version</button>}
      </div>
    } />
  );
}
