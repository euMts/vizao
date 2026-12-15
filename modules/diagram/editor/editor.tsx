"use client";

import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { createRectangle, type Diagram } from "../domain/schema";
import { Canvas } from "./canvas";
import { EditorHeader } from "./editor-header";
import { Inspector } from "./inspector";
import { createEditorStore } from "./store";
import "@xyflow/react/dist/style.css";
import "./editor.css";

type EditorProps = {
  initialDiagram: Diagram;
  onChange: (diagram: Diagram) => void;
  status?: ReactNode;
};

export function DiagramEditor(props: EditorProps) {
  return <ReactFlowProvider><EditorWorkspace {...props} /></ReactFlowProvider>;
}

function EditorWorkspace({ initialDiagram, onChange, status }: EditorProps) {
  const [store] = useState(() => createEditorStore(initialDiagram, onChange));
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const inspectorId = useId();
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const flow = useReactFlow();
  const diagram = useStore(store, (state) => state.diagram);
  const selection = useStore(store, (state) => state.selection);
  const error = useStore(store, (state) => state.error);
  const { dispatch, selectOnly } = store.getState();

  function addRectangle() {
    const bounds = canvas.current?.getBoundingClientRect();
    if (!bounds) return;
    const center = flow.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
    const node = createRectangle(crypto.randomUUID(), { x: Math.round(center.x - 80), y: Math.round(center.y - 40) });
    while (store.getState().diagram.nodes.some(({ position }) =>
      Math.abs(position.x - node.position.x) < 16 && Math.abs(position.y - node.position.y) < 16)) {
      node.position.x += 24;
      node.position.y += 24;
    }
    dispatch({ type: "addNode", node });
    selectOnly([node.id]);
  }

  function closeInspector() {
    setInspectorOpen(false);
    inspectorToggle.current?.focus();
  }

  return (
    <div className="diagram-editor">
      <EditorHeader name={diagram.name} onRename={(name) => dispatch({ type: "rename", name })} status={status} onAddRectangle={addRectangle}
        inspectorId={inspectorId} inspectorOpen={inspectorOpen} inspectorToggle={inspectorToggle}
        onToggleInspector={() => setInspectorOpen(!inspectorOpen)} />
      {error && <p className="diagram-command-error" role="alert">{error}</p>}
      <main className="diagram-workspace" aria-label="Diagram editor">
        <Canvas store={store} wrapper={canvas} onAddRectangle={addRectangle} />
        <Inspector id={inspectorId} open={inspectorOpen} onClose={closeInspector}
          diagram={diagram} selection={selection} store={store} />
      </main>
    </div>
  );
}
