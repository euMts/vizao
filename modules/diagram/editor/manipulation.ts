import { useCallback, useEffect, type RefObject } from "react";
import {
  cloneFragment, getFragment, parseFragment, serializeFragment, translateFragment, type DiagramFragment,
} from "../domain/fragments";
import { getNodeBounds } from "../geometry/primitives";
import { unknownShapeMessage, type Point } from "../domain/schema";
import type { EditorStore } from "./store";

const clipboardType = "application/x-vizao";
const legacyClipboardType = "application/x-duckagram";
const copyOffset = { x: 24, y: 24 };

function boundsOf(fragment: DiagramFragment) {
  const boxes = fragment.nodes.map(getNodeBounds);
  if (!boxes.length) {
    for (const edge of fragment.edges) {
      for (const endpoint of [edge.source, edge.target]) {
        if (endpoint.kind === "free") {
          const { x, y } = endpoint.point;
          boxes.push({ left: x, right: x, top: y, bottom: y });
        }
      }
    }
  }
  return boxes.length ? {
    left: Math.min(...boxes.map(({ left }) => left)),
    right: Math.max(...boxes.map(({ right }) => right)),
    top: Math.min(...boxes.map(({ top }) => top)),
    bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
  } : undefined;
}

export function useManipulation(store: EditorStore, wrapper: RefObject<HTMLDivElement | null>, toCanvas: (point: Point) => Point) {
  const insert = useCallback((fragment: DiagramFragment) => {
    const before = store.getState().diagram;
    store.getState().dispatch({ type: "addElements", ...fragment });
    if (store.getState().diagram !== before) {
      store.getState().selectOnly([...fragment.nodes, ...fragment.edges].map(({ id }) => id));
    }
  }, [store]);

  useEffect(() => {
    function handleClipboard(event: ClipboardEvent) {
      if (event.defaultPrevented || !event.clipboardData || !(event.target instanceof Element) ||
          event.target.closest("input, textarea, select, [contenteditable], [role='dialog'], .diagram-contextual-toolbar") ||
          (event.target !== document.body && !wrapper.current?.contains(event.target))) return;
      const { diagram, selection, dispatch, assistantRunning } = store.getState();
      if (assistantRunning && event.type !== "copy") {
        event.preventDefault();
        return;
      }

      if (event.type === "paste") {
        const data = event.clipboardData.getData(clipboardType) ||
          event.clipboardData.getData(legacyClipboardType) ||
          event.clipboardData.getData("text/plain");
        const fragment = parseFragment(data, () => store.setState({ error: unknownShapeMessage }));
        if (!fragment) return;
        event.preventDefault();
        const bounds = boundsOf(fragment);
        const canvas = wrapper.current?.getBoundingClientRect();
        const center = canvas && toCanvas({ x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 2 });
        const offset = bounds && center ? {
          x: center.x - (bounds.left + bounds.right) / 2,
          y: center.y - (bounds.top + bounds.bottom) / 2,
        } : copyOffset;
        insert(translateFragment(cloneFragment(fragment, diagram, () => crypto.randomUUID()), offset));
        return;
      }

      const fragment = getFragment(diagram, selection, { descendants: event.type !== "cut" });
      if (!fragment.nodes.length && !fragment.edges.length) return;
      const data = serializeFragment(fragment);
      event.clipboardData.setData(clipboardType, data);
      event.clipboardData.setData("text/plain", data);
      event.preventDefault();
      if (event.type === "cut") {
        dispatch({ type: "removeElements", nodeIds: fragment.nodes.map(({ id }) => id), edgeIds: fragment.edges.map(({ id }) => id) });
      }
    }

    const events = ["copy", "cut", "paste"] as const;
    for (const event of events) document.addEventListener(event, handleClipboard);
    return () => { for (const event of events) document.removeEventListener(event, handleClipboard); };
  }, [insert, store, toCanvas, wrapper]);

  const duplicate = useCallback((direction?: Point) => {
    const { diagram, selection } = store.getState();
    const fragment = getFragment(diagram, selection, { descendants: true });
    const bounds = boundsOf(fragment);
    const offset = direction ? {
      x: direction.x * (bounds ? bounds.right - bounds.left + copyOffset.x : copyOffset.x),
      y: direction.y * (bounds ? bounds.bottom - bounds.top + copyOffset.y : copyOffset.y),
    } : copyOffset;
    insert(translateFragment(cloneFragment(fragment, diagram, () => crypto.randomUUID()), offset));
  }, [insert, store]);

  return { insert, duplicate };
}
