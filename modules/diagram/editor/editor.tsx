"use client";

import { ReactFlowProvider } from "@xyflow/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { Diagram } from "../domain/schema";
import { createRouteIndex } from "../geometry/route-index";
import { Canvas } from "./canvas";
import { ShapeAssets, type ShapeAssetSources } from "./shape-asset";
import { AssistantPanel } from "./ai-panel";
import { EditorHeader } from "./editor-header";
import { Inspector } from "./inspector";
import { createEditorStore } from "./store";
import { measureEditorText } from "./text-measure";
import "@xyflow/react/dist/style.css";
import "./editor.css";

type EditorProps = {
  initialDiagram: Diagram;
  shapeAssets: ShapeAssetSources;
  onChange: (diagram: Diagram) => void;
  status?: ReactNode;
  prepareAssistant: (signal: AbortSignal) => Promise<{ revision: number; release: () => void; save: () => Promise<number | null>; saveFailure: () => "error" | "conflict" | null }>;
  flushBeforeLeaving: () => Promise<boolean>;
  saveStatus?: "saved" | "pending" | "saving" | "error" | "conflict";
};

export function DiagramEditor(props: EditorProps) {
  return (
    <ShapeAssets.Provider value={props.shapeAssets}>
      <ReactFlowProvider><EditorWorkspace {...props} /></ReactFlowProvider>
    </ShapeAssets.Provider>
  );
}

function EditorWorkspace({ initialDiagram, onChange, status, prepareAssistant, flushBeforeLeaving, saveStatus = "saved" }: EditorProps) {
  const [store] = useState(() => createEditorStore(initialDiagram, onChange, measureEditorText));
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const inspectorId = useId();
  const assistantId = useId();
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [routes] = useState(createRouteIndex);
  const diagram = useStore(store, (state) => state.diagram);
  const selection = useStore(store, (state) => state.selection);
  const error = useStore(store, (state) => state.error);
  const assistantRunning = useStore(store, (state) => state.assistantRunning);
  const cancelAssistantRef = useRef<(() => void) | null>(null);
  const { dispatch } = store.getState();

  function closeInspector() {
    setInspectorOpen(false);
    inspectorToggle.current?.focus();
  }

  return (
    <div className="diagram-editor">
      <EditorHeader name={diagram.name} onRename={(name) => dispatch({ type: "rename", name })} status={status} assistantRunning={assistantRunning}
        onLeave={async () => { cancelAssistantRef.current?.(); return flushBeforeLeaving(); }}
        inspectorId={inspectorId} inspectorOpen={inspectorOpen} inspectorToggle={inspectorToggle}
        onToggleInspector={() => setInspectorOpen(!inspectorOpen)}
        assistantId={assistantId} assistantOpen={assistantOpen} onToggleAssistant={() => setAssistantOpen((open) => !open)} />
      {error && <p className="diagram-command-error" role="alert">{error}</p>}
      <main className="diagram-workspace" aria-label="Diagram editor">
        <Canvas store={store} wrapper={canvas} routes={routes} />
        <Inspector id={inspectorId} open={inspectorOpen} onClose={closeInspector}
          diagram={diagram} selection={selection} store={store} routes={routes} />
        <AssistantPanel id={assistantId} open={assistantOpen} onClose={() => setAssistantOpen(false)}
          store={store} saveStatus={saveStatus} prepareAssistant={prepareAssistant} cancelAssistantRef={cancelAssistantRef} />
      </main>
    </div>
  );
}
