import { createStore } from "zustand";
import { editDiagram, type DiagramCommand } from "../domain/commands";
import { expandGroups } from "../domain/groups";
import type { Diagram, Point, Size } from "../domain/schema";

type Preview = { position: Point; size?: Size; rotation?: number };
export type EditorState = {
  diagram: Diagram;
  selection: ReadonlySet<string>;
  preview: ReadonlyMap<string, Preview>;
  error: string | null;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: (command: DiagramCommand, historyGroup?: symbol) => void;
  select: (changes: { id: string; selected: boolean }[]) => void;
  selectOnly: (ids: Iterable<string>) => void;
  undo: () => void;
  redo: () => void;
  previewNode: (id: string, preview: Preview | null) => void;
};

export function createEditorStore(diagram: Diagram, onChange: (diagram: Diagram) => void) {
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
    dispatch(command, historyGroup) {
      const state = get();
      const result = editDiagram(state.diagram, command);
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
      const selection = command.type === "removeElements"
        ? new Set([...state.selection].filter((id) => diagram.nodes.some((node) => node.id === id) || diagram.edges.some((edge) => edge.id === id)))
        : state.selection;
      set({ diagram, selection, error: null, canUndo: past.length > 0, canRedo: future.length > 0 });
      onChange(diagram);
    },
    select(changes) {
      if (!changes.length) return;
      const state = get();
      const selection = new Set(state.selection);
      for (const { id, selected } of changes) {
        const node = state.diagram.nodes.find((node) => node.id === id);
        const ids = node?.groupId ? expandGroups(state.diagram.nodes, [id]) : [id];
        for (const member of ids) {
          if (selected) selection.add(member);
          else selection.delete(member);
        }
      }
      set({ selection });
    },
    selectOnly(ids) {
      set({ selection: expandGroups(get().diagram.nodes, ids) });
    },
    undo() {
      restore(past, future);
    },
    redo() {
      restore(future, past);
    },
    previewNode(id, value) {
      const preview = new Map(get().preview);
      if (value) preview.set(id, value);
      else preview.delete(id);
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
