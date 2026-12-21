import { createStore } from "zustand";
import { applyAiOperations, type AiApplyRequest } from "@/modules/ai/apply";
import { editDiagram, updateNodeContent, type DiagramCommand } from "../domain/commands";
import { expandGroups } from "../domain/groups";
import type { Diagram, DiagramNode, Point, Size } from "../domain/schema";
import { isBlankText, type TextMeasure } from "../geometry/text-layout";

type TextEdit = { base: DiagramNode; draft: DiagramNode; created: boolean };

type Preview = { position: Point; size?: Size; rotation?: number };
export type EditorState = {
  diagram: Diagram;
  selection: ReadonlySet<string>;
  preview: ReadonlyMap<string, Preview>;
  error: string | null;
  canUndo: boolean;
  canRedo: boolean;
  undoableRunId: string | null;
  assistantRunning: boolean;
  dispatch: (command: DiagramCommand, historyGroup?: symbol) => void;
  undoAssistant: (runId: string) => void;
  textEdit: TextEdit | null;
  beginTextEdit: (node: DiagramNode, created: boolean) => void;
  draftText: (id: string, label: string) => void;
  finishTextEdit: (id: string, label: string, action: "commit" | "cancel") => void;
  select: (changes: { id: string; selected: boolean }[]) => void;
  selectOnly: (ids: Iterable<string>) => void;
  undo: () => void;
  redo: () => void;
  previewNode: (id: string, preview: Preview | null) => void;
  previewNodes: (updates: ReadonlyMap<string, Preview | null>) => void;
};

export function createEditorStore(diagram: Diagram, onChange: (diagram: Diagram) => void, measure?: TextMeasure) {
  type Snapshot = Pick<EditorState, "diagram" | "selection">;
  const past: Snapshot[] = [];
  const future: Snapshot[] = [];
  const pastOrigins: Array<string | null> = [];
  const futureOrigins: Array<string | null> = [];
  let contentVersion = 0;
  let lastHistoryGroup: symbol | undefined;
  const historyFlags = () => ({
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undoableRunId: pastOrigins.at(-1) ?? null,
  });

  const store = createStore<EditorState>((set, get) => ({
    diagram,
    selection: new Set(),
    preview: new Map(),
    error: null,
    canUndo: false,
    canRedo: false,
    undoableRunId: null,
    assistantRunning: false,
    textEdit: null,
    dispatch(command, historyGroup) {
      const state = get();
      if (state.assistantRunning && command.type !== "updateViewport") return;
      const result = editDiagram(state.diagram, command, measure);
      if (!result.ok) {
        set({ error: result.message });
        return;
      }
      const { diagram } = result;
      if (diagram === state.diagram) return;
      if (command.type !== "updateViewport") {
        contentVersion += 1;
        if (!historyGroup || historyGroup !== lastHistoryGroup) {
          past.push({ diagram: state.diagram, selection: state.selection });
          pastOrigins.push(null);
        }
        lastHistoryGroup = historyGroup;
        if (past.length > 100) {
          past.shift();
          pastOrigins.shift();
        }
        future.length = 0;
        futureOrigins.length = 0;
      }
      let selection = state.selection;
      if (diagram.nodes.length < state.diagram.nodes.length || diagram.edges.length < state.diagram.edges.length) {
        const present = new Set([...diagram.nodes, ...diagram.edges].map(({ id }) => id));
        selection = new Set([...selection].filter((id) => present.has(id)));
      }
      set({ diagram, selection, error: null, ...historyFlags() });
      // Camera moves change only the viewport. They ride along with the next content save
      // instead of sending a request and creating a revision on their own.
      if (command.type !== "updateViewport") onChange(diagram);
    },
    select(changes) {
      if (!changes.length) return;
      const state = get();
      const selection = new Set(state.selection);
      for (const { id, selected } of changes) {
        const node = state.diagram.nodes.find((node) => node.id === id);
        if (selected && !node && !state.diagram.edges.some((edge) => edge.id === id)) continue;
        const ids = node?.groupId ? expandGroups(state.diagram.nodes, [id]) : [id];
        for (const member of ids) {
          if (selected) selection.add(member);
          else selection.delete(member);
        }
      }
      set({ selection });
    },
    selectOnly(ids) {
      const { diagram } = get();
      const present = new Set([...diagram.nodes, ...diagram.edges].map(({ id }) => id));
      set({ selection: expandGroups(diagram.nodes, [...ids].filter((id) => present.has(id))) });
    },
    undo() {
      restore(past, future, pastOrigins, futureOrigins);
    },
    redo() {
      restore(future, past, futureOrigins, pastOrigins);
    },
    undoAssistant(runId) {
      if (pastOrigins.at(-1) !== runId) return;
      restore(past, future, pastOrigins, futureOrigins);
    },
    beginTextEdit(node, created) {
      if (get().assistantRunning) return;
      set({ textEdit: { base: node, draft: node, created } });
    },
    draftText(id, label) {
      const { textEdit } = get();
      if (textEdit?.draft.id !== id || textEdit.draft.data.label === label) return;
      const draft = updateNodeContent(textEdit.base, label, textEdit.base.style, measure);
      set({ textEdit: { ...textEdit, draft } });
    },
    finishTextEdit(id, label, action) {
      const { textEdit, dispatch } = get();
      if (textEdit?.draft.id !== id) return;
      set({ textEdit: null });
      if (textEdit.created) {
        if (isBlankText(label)) return;
        const { base } = textEdit;
        dispatch({ type: "addNode", node: { ...base, data: { ...base.data, label } } });
        if (get().diagram.nodes.some((node) => node.id === id)) get().selectOnly([id]);
      } else if (action === "commit") {
        const node = get().diagram.nodes.find((node) => node.id === id);
        if (node && node.data.label !== label) dispatch({ type: "updateNode", id, label, style: node.style });
      }
    },
    previewNode(id, value) {
      get().previewNodes(new Map([[id, value]]));
    },
    previewNodes(updates) {
      if (get().assistantRunning || !updates.size) return;
      const preview = new Map(get().preview);
      for (const [id, value] of updates) {
        if (value) preview.set(id, value);
        else preview.delete(id);
      }
      set({ preview });
    },
  }));

  return Object.assign(store, { beginAssistant });

  function beginAssistant(signal: AbortSignal) {
    const initial = store.getState();
    if (initial.assistantRunning || signal.aborted) return null;
    const version = contentVersion;
    store.setState({ assistantRunning: true, preview: new Map(), textEdit: null, error: null });
    let active = true;
    let committed = false;
    function release() {
      if (!active) return;
      active = false;
      signal.removeEventListener("abort", release);
      store.setState({ assistantRunning: false });
    }
    signal.addEventListener("abort", release, { once: true });
    return {
      snapshot: initial.diagram,
      selection: [...initial.selection],
      release,
      async commit(request: AiApplyRequest & { runId: string }) {
        if (!active || committed || version !== contentVersion) return { ok: false, reason: "stale" } as const;
        const result = await applyAiOperations(initial.diagram, request);
        if (!active || committed || version !== contentVersion) return { ok: false, reason: "stale" } as const;
        if (!result.ok || !result.changed) return result;
        committed = true;
        contentVersion += 1;
        const state = store.getState();
        const diagram = { ...result.diagram, viewport: state.diagram.viewport, revision: state.diagram.revision };
        past.push({ diagram: state.diagram, selection: state.selection });
        pastOrigins.push(request.runId);
        future.length = futureOrigins.length = 0;
        lastHistoryGroup = undefined;
        if (past.length > 100) {
          past.shift();
          pastOrigins.shift();
        }
        const present = new Set([...diagram.nodes, ...diagram.edges].map(({ id }) => id));
        store.setState({
          diagram,
          selection: new Set([...state.selection].filter((id) => present.has(id))),
          ...historyFlags(),
        });
        onChange(diagram);
        return { ...result, diagram };
      },
    };
  }

  function restore(from: Snapshot[], to: Snapshot[], fromOrigins: Array<string | null>, toOrigins: Array<string | null>) {
    if (store.getState().assistantRunning) return;
    lastHistoryGroup = undefined;
    const snapshot = from.pop();
    const origin = fromOrigins.pop();
    if (!snapshot || origin === undefined) return;
    contentVersion += 1;
    const state = store.getState();
    to.push({ diagram: state.diagram, selection: state.selection });
    toOrigins.push(origin);
    const diagram = { ...snapshot.diagram, revision: state.diagram.revision, viewport: state.diagram.viewport };
    store.setState({
      diagram,
      selection: snapshot.selection,
      preview: new Map(),
      error: null,
      ...historyFlags(),
    });
    onChange(diagram);
  }
}

export type EditorStore = ReturnType<typeof createEditorStore>;
