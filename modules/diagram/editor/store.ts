import { createStore } from "zustand";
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
  dispatch: (command: DiagramCommand, historyGroup?: symbol) => void;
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
  let lastHistoryGroup: symbol | undefined;

  const store = createStore<EditorState>((set, get) => ({
    diagram,
    selection: new Set(),
    preview: new Map(),
    error: null,
    canUndo: false,
    canRedo: false,
    textEdit: null,
    dispatch(command, historyGroup) {
      const state = get();
      const result = editDiagram(state.diagram, command, measure);
      if (!result.ok) {
        set({ error: result.message });
        return;
      }
      const { diagram } = result;
      if (diagram === state.diagram) return;
      if (command.type !== "updateViewport") {
        if (!historyGroup || historyGroup !== lastHistoryGroup) {
          past.push({ diagram: state.diagram, selection: state.selection });
        }
        lastHistoryGroup = historyGroup;
        if (past.length > 100) past.shift();
        future.length = 0;
      }
      let selection = state.selection;
      if (diagram.nodes.length < state.diagram.nodes.length || diagram.edges.length < state.diagram.edges.length) {
        const present = new Set([...diagram.nodes, ...diagram.edges].map(({ id }) => id));
        selection = new Set([...selection].filter((id) => present.has(id)));
      }
      set({ diagram, selection, error: null, canUndo: past.length > 0, canRedo: future.length > 0 });
      onChange(diagram);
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
      restore(past, future);
    },
    redo() {
      restore(future, past);
    },
    beginTextEdit(node, created) {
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
      if (!updates.size) return;
      const preview = new Map(get().preview);
      for (const [id, value] of updates) {
        if (value) preview.set(id, value);
        else preview.delete(id);
      }
      set({ preview });
    },
  }));

  return store;

  function restore(from: Snapshot[], to: Snapshot[]) {
    lastHistoryGroup = undefined;
    const snapshot = from.pop();
    if (!snapshot) return;
    const state = store.getState();
    to.push({ diagram: state.diagram, selection: state.selection });
    const diagram = { ...snapshot.diagram, revision: state.diagram.revision, viewport: state.diagram.viewport };
    store.setState({
      diagram,
      selection: snapshot.selection,
      preview: new Map(),
      error: null,
      canUndo: past.length > 0,
      canRedo: future.length > 0,
    });
    onChange(diagram);
  }
}

export type EditorStore = ReturnType<typeof createEditorStore>;
