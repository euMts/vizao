import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type RefObject } from "react";
import {
  Background, ConnectionMode, Controls, PanOnScrollMode, ReactFlow, ViewportPortal,
  useKeyPress, useReactFlow, type OnDelete, type OnEdgesChange, type OnNodesChange, type Viewport,
} from "@xyflow/react";
import { useStore } from "zustand";
import { inputLimits } from "../../../lib/input-limits";
import { cloneFragment, getFragment, translateFragment, type DiagramFragment } from "../domain/fragments";
import { contentsBlockedIds, dropContainerId, edgeVisuallyHidden, isEffectivelyHidden, isEffectivelyLocked, moveBlockedByLockedDescendant } from "../domain/membership";
import { createShape, type DiagramNode, type Point } from "../domain/schema";
import { isShapeId, shapes, type ShapeId } from "../domain/shapes";
import type { AlignmentGuide } from "../geometry/guides";
import { resizeNode } from "../domain/commands";
import { getNodeOrder } from "../domain/node-order";
import { measureEditorText } from "./text-measure";
import type { RouteIndex } from "../geometry/route-index";
import { getEdgeSegments } from "../geometry/routes";
import { ContextualToolbar } from "./contextual-toolbar";
import { ContainerFill } from "./card-artwork";
import type { CardGeometry } from "./card-controls";
import type { ResizeDirection } from "../geometry/resize";
import { useConnectionController } from "./connection-controls";
import { snappedLocation } from "./connection-drag";
import { ConnectionDraft, ConnectionLabelEditor, edgeGeometry } from "./connection-path";
import { ConnectionSelectionOverlay, useEdgeEditing } from "./edge-controls";
import type { ControlLifecycle, ControlMode, ControlSession } from "./control-session";
import { edgeTypes, nodeTypes, type EndpointAnchorNode, type FlowEdge, type FlowNode } from "./flow-elements";
import { adaptEdges } from "./flow-edge-adapter";
import { cardLayerRanks } from "./canvas-layers";
import { useManipulation } from "./manipulation";
import { AlignmentGuides } from "./alignment-guides";
import { CanvasToolbar, type CanvasTool, type ShapePanel } from "./canvas-toolbar";
import { acceptsCanvasShortcut, canvasFieldSelector, canvasPanelSelector } from "./shortcut-scope";
import { dragRoots, previewMove } from "./drag-move";
import { LayersPanel } from "./layers-panel";
import { assistantWorkingDescription, assistantWorkingTitle } from "./property-controls";
import { shapeDragType } from "./shape-library";
import { createShapePreferences } from "./shape-preferences";
import { commitShapePlacement } from "./shape-placement";
import type { EditorStore } from "./store";

// Show the whole diagram on open without enlarging small ones past their natural size.
const openingView = { padding: 0.15, maxZoom: 1 };

function reusableCard(previous: FlowNode | undefined, next: FlowNode): FlowNode {
  if (!previous || previous.type !== "shape" || next.type !== "shape") return next;
  const before = previous.data;
  const after = next.data;
  if (before.node !== after.node || previous.selected !== next.selected || previous.zIndex !== next.zIndex ||
    previous.className !== next.className || previous.draggable !== next.draggable || previous.selectable !== next.selectable ||
    previous.connectable !== next.connectable || previous.deletable !== next.deletable || previous.focusable !== next.focusable ||
    previous.position !== next.position || previous.width !== next.width || previous.height !== next.height ||
    before.editing !== after.editing || before.dropTarget !== after.dropTarget || before.locked !== after.locked ||
    before.lockedContents !== after.lockedContents || before.target !== after.target || before.connector !== after.connector ||
    before.finishEditing !== after.finishEditing || before.onGeometry !== after.onGeometry || before.lifecycle !== after.lifecycle ||
    before.onTextDraft !== after.onTextDraft || before.onFitText !== after.onFitText) return next;
  return previous;
}

function reusableEdge(previous: FlowEdge | undefined, next: FlowEdge): FlowEdge {
  if (!previous || previous.source !== next.source || previous.target !== next.target ||
    previous.sourceHandle !== next.sourceHandle || previous.targetHandle !== next.targetHandle ||
    previous.selected !== next.selected || previous.className !== next.className ||
    previous.data?.segments !== next.data?.segments || previous.data?.preview !== next.data?.preview ||
    previous.data?.routingReversed !== next.data?.routingReversed || previous.data?.strokeLinejoin !== next.data?.strokeLinejoin ||
    previous.data?.style !== next.data?.style || previous.ariaLabel !== next.ariaLabel ||
    previous.data?.label?.text !== next.data?.label?.text || previous.data?.label?.atSource !== next.data?.label?.atSource) return next;
  return previous;
}

function reusableAnchor(previous: EndpointAnchorNode | undefined, next: EndpointAnchorNode): EndpointAnchorNode {
  if (!previous || previous.position.x !== next.position.x || previous.position.y !== next.position.y) return next;
  return previous;
}

export function Canvas({ store, wrapper, routes }: {
  store: EditorStore;
  wrapper: RefObject<HTMLDivElement | null>;
  routes: RouteIndex;
}) {
  const diagram = useStore(store, (state) => state.diagram);
  const order = getNodeOrder(diagram);
  const preview = useStore(store, (state) => state.preview);
  const textEdit = useStore(store, (state) => state.textEdit);
  const selection = useStore(store, (state) => state.selection);
  const assistantRunning = useStore(store, (state) => state.assistantRunning);
  const canUndo = useStore(store, (state) => state.canUndo);
  const canRedo = useStore(store, (state) => state.canRedo);
  const [tool, setTool] = useState<CanvasTool>("select");
  const [shapePanel, setShapePanel] = useState<ShapePanel>();
  const [shape, setShape] = useState<ShapeId>();
  const [shapePreferences] = useState(createShapePreferences);
  const { dispatch, previewNode, previewNodes, select, selectOnly, undo, redo, beginTextEdit, draftText, finishTextEdit } = store.getState();
  const flow = useReactFlow<FlowNode, FlowEdge>();
  const toCanvas = flow.screenToFlowPosition;
  const { duplicate, insert } = useManipulation(store, wrapper, toCanvas);
  const [controlMode, setControlMode] = useState<ControlMode>();
  const control = useRef<ControlSession | null>(null);
  const suppressControlClick = useRef(false);
  const lifecycle = useMemo<ControlLifecycle>(() => ({
    begin(session) {
      if (store.getState().assistantRunning || control.current) return false;
      control.current = session;
      setControlMode(session.mode);
      return true;
    },
    end() {
      control.current = null;
      suppressControlClick.current = true;
      setControlMode(undefined);
    },
  }), [store]);
  const connection = useConnectionController(store, wrapper, toCanvas, flow.getZoom, lifecycle);
  const { preview: connectionPreview, start: startConnection, update: updateConnection, finish: finishConnection, lost: loseConnection } = connection;
  const edgeEditor = useEdgeEditing(store, toCanvas, lifecycle);
  const connector = useMemo(() => ({ start: startConnection, update: updateConnection, finish: finishConnection, lost: loseConnection }),
    [startConnection, updateConnection, finishConnection, loseConnection]);
  const spacePressed = useKeyPress("Space");
  const panning = !controlMode && (tool === "pan" || spacePressed);
  const [editingShapeId, setEditingShapeId] = useState<string>();
  const editingId = textEdit?.draft.id ?? editingShapeId;
  const [context, setContext] = useState<{ id: string; selection: ReadonlySet<string>; sequence: number }>();
  const focusedContext = useRef<typeof context>(undefined);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>();
  // Decided once on open. An empty canvas would keep the fit queued and move the camera at the first card.
  const [fitOnOpen] = useState(() => diagram.nodes.some((node) => !isEffectivelyHidden(diagram.nodes, node.id)));
  const [viewportMoving, setViewportMoving] = useState(false);
  const [labelEditId, setLabelEditId] = useState<string | null>(null);
  const [rightPanning, setRightPanning] = useState(false);
  const rightDrag = useRef<{ pointerId: number; start: Point; viewport: Viewport; nodeId?: string; moved: boolean } | null>(null);
  const branchDrag = useRef<{ pointerId: number; edgeId: string; start: Point } | null>(null);
  const copyDrag = useRef<{ pointerId: number; start: Point; fragment: DiagramFragment; preview?: DiagramFragment } | null>(null);
  const [ghost, setGhost] = useState<DiagramFragment>();
  const [guides, setGuides] = useState<readonly AlignmentGuide[]>([]);
  const [dropTarget, setDropTarget] = useState<string>();
  const [layersOpen, setLayersOpen] = useState(false);
  const dragAssist = useRef<{ bypass: boolean; point?: Point; refused: boolean; cancelled: boolean; moveSession: boolean }>({
    bypass: false, refused: false, cancelled: false, moveSession: false,
  });
  const cardCache = useRef<FlowNode[]>([]);
  const routeCache = useRef<{ edges: FlowEdge[]; anchors: EndpointAnchorNode[] }>({ edges: [], anchors: [] });

  const closeShapePanel = useCallback((restoreFocus = false) => {
    if (restoreFocus) wrapper.current?.querySelector<HTMLButtonElement>(".diagram-tool-category > button")
      ?.focus({ preventScroll: true });
    setShapePanel(undefined);
  }, [wrapper]);

  const placementShape = shape ?? (tool === "text" ? "text" as const : undefined);
  const canPlace = Boolean(!assistantRunning && placementShape && !panning && !controlMode);

  useLayoutEffect(() => store.subscribe((state, previous) => {
    if (!state.assistantRunning || previous.assistantRunning) return;
    control.current?.cancel();
    branchDrag.current = null;
    copyDrag.current = null;
    setGhost(undefined);
    setEditingShapeId(undefined);
    setContext(undefined);
    setDropTarget(undefined);
    setGuides([]);
    setShape(undefined);
    setTool((current) => current === "text" ? "select" : current);
    setShapePanel(undefined);
  }), [store]);

  function chooseShape(id: ShapeId) {
    setTool("select");
    setShape(id);
  }

  function placeShape(id: ShapeId, point: Point) {
    if (store.getState().assistantRunning) return;
    const center = toCanvas(point);
    const draft = createShape(id, crypto.randomUUID(), { x: 0, y: 0 });
    const node = {
      ...draft,
      position: {
        x: Math.round(center.x - draft.size.width / 2),
        y: Math.round(center.y - draft.size.height / 2),
      },
    };
    if (shapes[id].capabilities.contentSizing) {
      beginTextEdit(node, true);
    } else {
      if (!commitShapePlacement(store, node, shapePreferences.recordPlacement)) return;
      selectOnly([node.id]);
      setEditingShapeId(node.id);
    }
    setShape(undefined);
    setTool("select");
  }

  function isShapeDrop(event: DragEvent<HTMLDivElement>) {
    return !store.getState().assistantRunning && event.dataTransfer.types.includes(shapeDragType) && event.target instanceof Element &&
      Boolean(event.target.closest(".react-flow__renderer"));
  }

  const editNode = useCallback((node: DiagramNode) => {
    if (store.getState().assistantRunning) return;
    if (shapes[node.type].capabilities.contentSizing) beginTextEdit(node, false);
    else setEditingShapeId(node.id);
  }, [beginTextEdit, store]);

  useEffect(() => {
    const canvas = wrapper.current;
    if (!canvas) return;

    // React Flow consumes viewport gestures. Contain wheel events that reach the
    // wrapper, including events over the toolbar, controls, and popovers.
    function containWheel(event: WheelEvent) {
      event.stopPropagation();
      const target = event.target;
      const canScrollPopover = target instanceof Element && target.closest(".diagram-property-popover") &&
        !target.closest("input, select") && !event.ctrlKey && !event.metaKey;
      if (!canScrollPopover) event.preventDefault();
    }

    canvas.addEventListener("wheel", containWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", containWheel);
  }, [wrapper]);

  const openContext = useCallback((id: string) => {
    if (!store.getState().selection.has(id)) selectOnly([id]);
    setDismissed(undefined);
    setContext((current) => ({ id, selection: store.getState().selection, sequence: (current?.sequence ?? 0) + 1 }));
  }, [selectOnly, store]);

  useEffect(() => {
    function dismissOutside(event: MouseEvent) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) {
        setDismissed(store.getState().selection);
      }
    }
    document.addEventListener("click", dismissOutside, true);
    return () => document.removeEventListener("click", dismissOutside, true);
  }, [store, wrapper]);

  useEffect(() => {
    const arrows: Record<string, Point> = {
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
    };
    function handleKey(event: KeyboardEvent) {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || !(target instanceof Element)) return;
      if (target.closest(canvasPanelSelector)) return;
      if (event.key === "Escape") {
        if (target.closest("[data-layer-popover]")) return;
        if (target.closest(".diagram-header-name input, .diagram-shape-library")) return;
        const drawerClose = target.closest(".diagram-inspector[data-open=true]")?.querySelector(".diagram-inspector-close");
        if (drawerClose?.getClientRects().length) return;
        if (control.current) {
          event.preventDefault();
          event.stopPropagation();
          control.current.cancel();
          return;
        }
        if (editingId) return;
        if (shapePanel === "quick" || shape || tool === "text") {
          event.preventDefault();
          event.stopPropagation();
          if (shapePanel === "quick") closeShapePanel(true);
          else if (shape) setShape(undefined);
          else setTool("select");
          return;
        }
        const selection = store.getState().selection;
        if (!copyDrag.current && !selection.size) return;
        event.preventDefault();
        event.stopPropagation();
        if (copyDrag.current) {
          copyDrag.current = null;
          setGhost(undefined);
        } else {
          if (target.closest(".diagram-contextual-toolbar")) wrapper.current?.focus();
          selectOnly([]);
        }
        return;
      }
      if (control.current) return;
      if (target.closest(".diagram-contextual-toolbar button") && event.key.toLowerCase() === "z" &&
          (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        (event.shiftKey ? redo : undo)();
        return;
      }
      if (target.closest(`${canvasFieldSelector}, .diagram-ai-panel`) || (target !== document.body && !wrapper.current?.contains(target))) return;
      const state = store.getState();
      if (state.assistantRunning && !((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a")) return;
      const selectedNodes = state.diagram.nodes.filter(({ id }) => state.selection.has(id));
      const focusedId = target.closest(".react-flow__node")?.getAttribute("data-id");
      const selectedNode = state.selection.size === 1 ? selectedNodes[0] : selectedNodes.find(({ id }) => focusedId === id);
      const direction = arrows[event.key];
      const modifier = event.metaKey || event.ctrlKey;
      if (modifier && !event.altKey) {
        const key = event.key.toLowerCase();
        if (!["a", "d", "g", "z"].includes(key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (key === "a") selectOnly([...state.diagram.nodes, ...state.diagram.edges].map(({ id }) => id));
        if (key === "d") duplicate();
        if (key === "g") {
          const ids = selectedNodes.map(({ id }) => id);
          dispatch(event.shiftKey ? { type: "ungroupNodes", ids } : { type: "groupNodes", ids, groupId: crypto.randomUUID() });
        }
        if (key === "z") (event.shiftKey ? redo : undo)();
        return;
      }
      if (direction && event.altKey && !modifier && selectedNodes.length) {
        event.preventDefault();
        event.stopPropagation();
        duplicate(direction);
        return;
      }
      const surface = acceptsCanvasShortcut(target, target === document.body || Boolean(wrapper.current?.contains(target)));
      if (!controlMode && surface && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        event.stopPropagation();
        if (state.selection.size) {
          dispatch({
            type: "removeElements",
            nodeIds: selectedNodes.map(({ id }) => id),
            edgeIds: state.diagram.edges.filter(({ id }) => state.selection.has(id)).map(({ id }) => id),
          });
        }
        return;
      }
      if (panning || !surface) return;
      if (direction && selectedNodes.length && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 10 : 1;
        dispatch({ type: "moveNodes", positions: selectedNodes.map(({ id, position }) => ({
          id, position: { x: position.x + direction.x * step, y: position.y + direction.y * step },
        })) });
      } else if (selectedNode && event.key === "Enter" && !event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        editNode(selectedNode);
      } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        const id = selectedNode?.id ?? selectedNodes.at(-1)?.id ??
          (state.selection.size === 1 ? state.selection.values().next().value : undefined);
        if (id) {
          event.preventDefault();
          openContext(id);
        }
      }
    }
    document.addEventListener("keydown", handleKey, true);
    return () => document.removeEventListener("keydown", handleKey, true);
  }, [closeShapePanel, controlMode, dispatch, duplicate, editNode, editingId, openContext, panning, redo, selectOnly, shape, shapePanel, store, tool, undo, wrapper]);

  function saveViewport(viewport: Viewport) {
    const current = store.getState().diagram.viewport;
    if (current.x !== viewport.x || current.y !== viewport.y || current.zoom !== viewport.zoom) {
      dispatch({ type: "updateViewport", viewport });
    }
  }

  function startPointer(event: PointerEvent<HTMLDivElement>) {
    if (control.current) return;
    suppressControlClick.current = false;
    if (!(event.target instanceof Element) || event.target.closest(".diagram-contextual-toolbar, .diagram-canvas-tools, .diagram-layers-panel")) return;
    const nodeId = event.target.closest(".react-flow__node")?.getAttribute("data-id") ?? undefined;
    const editable = !store.getState().assistantRunning;
    if (editable && event.button === 0 && event.altKey && !panning && nodeId && !event.target.closest(".nodrag")) {
      event.preventDefault();
      event.stopPropagation();
      const { diagram, selection } = store.getState();
      const ids = selection.has(nodeId) ? selection : new Set([nodeId]);
      copyDrag.current = {
        pointerId: event.pointerId,
        start: toCanvas({ x: event.clientX, y: event.clientY }),
        fragment: cloneFragment(getFragment(diagram, ids, { descendants: true }), diagram, () => crypto.randomUUID()),
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    // Read Alt before React Flow applies the drag. Its position update runs in the
    // same mousemove that reports the key, and it previously snapped that first event.
    if (editable && event.button === 0 && nodeId) {
      dragAssist.current.cancelled = false;
      const trackSnapBypass = (move: MouseEvent) => {
        dragAssist.current.bypass = move.altKey;
      };
      const stopSnapBypass = () => {
        dragAssist.current.bypass = false;
        window.removeEventListener("mousemove", trackSnapBypass, true);
        window.removeEventListener("mouseup", stopSnapBypass, true);
      };
      window.addEventListener("mousemove", trackSnapBypass, true);
      window.addEventListener("mouseup", stopSnapBypass, true);
    }
    if (editable && event.button === 0 && !panning && !editingId && !canPlace && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey &&
        !event.target.closest(".diagram-port-control, .diagram-edge-grip, .react-flow__controls")) {
      const edgeId = event.target.closest(".react-flow__edge")?.getAttribute("data-id");
      if (edgeId) branchDrag.current = { pointerId: event.pointerId, edgeId, start: { x: event.clientX, y: event.clientY } };
    }
    // React Flow handles right-drag on the pane. Its nodes and edges block native pan.
    if (event.button !== 2 || !event.target.closest(".react-flow__node, .react-flow__edge, .react-flow__nodesselection")) return;
    event.preventDefault();
    rightDrag.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      viewport: flow.getViewport(),
      nodeId: nodeId ?? (event.target.closest(".react-flow__nodesselection")
        ? order.findLast((id) => selection.has(id)) : undefined),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const branch = branchDrag.current;
    if (branch?.pointerId === event.pointerId &&
        Math.hypot(event.clientX - branch.start.x, event.clientY - branch.start.y) >= 3) {
      branchDrag.current = null;
      connection.startBranch(event, branch.edgeId, branch.start);
      connection.update(event);
    } else if (event.target === event.currentTarget) connection.update(event);
    const copy = copyDrag.current;
    if (copy?.pointerId === event.pointerId) {
      const current = toCanvas({ x: event.clientX, y: event.clientY });
      const delta = { x: current.x - copy.start.x, y: current.y - copy.start.y };
      if (!copy.preview && Math.hypot(delta.x, delta.y) * flow.getZoom() < 3) return;
      copy.preview = translateFragment(copy.fragment, delta);
      setGhost(copy.preview);
      return;
    }
    const drag = rightDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) < 3) return;
    if (!drag.moved) setRightPanning(true);
    drag.moved = true;
    void flow.setViewport({
      x: drag.viewport.x + event.clientX - drag.start.x,
      y: drag.viewport.y + event.clientY - drag.start.y,
      zoom: drag.viewport.zoom,
    });
  }

  function endPointer(event: PointerEvent<HTMLDivElement>) {
    if (branchDrag.current?.pointerId === event.pointerId) branchDrag.current = null;
    if (event.target === event.currentTarget) {
      if (event.type === "pointerup") connection.finish(event);
      else connection.lost(event);
    }
    const copy = copyDrag.current;
    if (copy?.pointerId === event.pointerId) {
      copyDrag.current = null;
      setGhost(undefined);
      if (copy.preview && event.type === "pointerup") {
        insert(copy.preview);
        wrapper.current?.focus();
      }
      return;
    }
    const drag = rightDrag.current;
    if (drag?.pointerId !== event.pointerId) return;
    rightDrag.current = null;
    if (drag.moved) {
      setRightPanning(false);
      saveViewport(flow.getViewport());
    } else if (drag.nodeId && event.type === "pointerup") openContext(drag.nodeId);
  }

  const onGeometry = useCallback((id: string, change: CardGeometry | null, commit: boolean) => {
    const current = store.getState().diagram.nodes.find((node) => node.id === id);
    if (!change || !current) {
      previewNode(id, null);
      return;
    }
    const rotating = change.rotation !== current.rotation;
    if (commit) {
      if (rotating) dispatch({ type: "rotateNode", id, rotation: change.rotation ?? 0 });
      else dispatch({ type: "resizeNode", id, position: change.position, size: change.size });
      previewNode(id, null);
    } else {
      const { position, size, rotation } = rotating ? change :
        resizeNode(current, change.size, change.position, measureEditorText);
      previewNode(id, { position, size, rotation });
    }
  }, [dispatch, previewNode, store]);

  const finishEditing = useCallback((id: string, label: string, action: "commit" | "cancel" = "commit") => {
    setEditingShapeId((current) => current === id ? undefined : current);
    const { textEdit, diagram } = store.getState();
    if (textEdit?.draft.id === id) {
      finishTextEdit(id, label, action);
      if (action === "cancel") wrapper.current?.focus({ preventScroll: true });
      return;
    }
    const node = diagram.nodes.find((item) => item.id === id);
    if (action === "commit" && node && !shapes[node.type].capabilities.contentSizing && node.data.label !== label) {
      dispatch({ type: "updateNode", id, label, style: node.style });
    }
  }, [dispatch, finishTextEdit, store, wrapper]);

  const fitText = useCallback((id: string, grip: ResizeDirection) => {
    dispatch({ type: "fitText", id, grip });
  }, [dispatch]);

  const canvasNodes = useMemo(() => new Map([
    ...diagram.nodes, ...(ghost?.nodes ?? []), ...(textEdit?.created ? [textEdit.draft] : []),
  ].map((node) => {
    if (textEdit?.draft.id === node.id) return [node.id, textEdit.draft];
    const change = preview.get(node.id);
    return [node.id, change ? { ...node, ...change, size: change.size ?? node.size } : node];
  })), [diagram.nodes, ghost, preview, textEdit]);

  const target = useMemo(() => connectionPreview &&
    snappedLocation(connectionPreview, canvasNodes, new Map(diagram.edges.map((edge) => [edge.id, edge]))),
  [canvasNodes, connectionPreview, diagram.edges]);
  const ghostIds = useMemo(() => new Set(ghost?.nodes.map(({ id }) => id)), [ghost]);
  const ranks = useMemo(() => cardLayerRanks([...order, ...ghostIds, ...(textEdit?.created ? [textEdit.draft.id] : [])]),
    [order, ghostIds, textEdit]);
  const movement = useMemo(() => {
    const locked = new Set<string>();
    const hidden = new Set<string>();
    for (const node of diagram.nodes) {
      if (isEffectivelyLocked(diagram.nodes, node.id)) locked.add(node.id);
      if (isEffectivelyHidden(diagram.nodes, node.id)) hidden.add(node.id);
    }
    return { locked, hidden, blocked: contentsBlockedIds(diagram.nodes) };
  }, [diagram.nodes]);

  /* eslint-disable react-hooks/refs -- Reuse the previous objects in this render. A state update would render and route the canvas twice per pointer move. */
  const cards = useMemo(() => {
    const previous = new Map(cardCache.current.map((node) => [node.id, node]));
    const next = Array.from(canvasNodes.values(), (node): FlowNode => {
      const ghostNode = ghostIds.has(node.id);
      const locked = assistantRunning || (!ghostNode && movement.locked.has(node.id));
      const built: FlowNode = {
        id: node.id,
        type: "shape",
        position: node.position,
        ...node.size,
        // The canvas owns these dimensions. Keep React Flow's handle bounds when a node changes.
        measured: node.size,
        zIndex: ranks.get(node.id),
        style: { pointerEvents: "none" },
        className: ghostNode ? "diagram-copy-preview" : undefined,
        ...(ghostNode && { selectable: false, draggable: false, connectable: false, focusable: false }),
        ...(node.id === editingId && { draggable: false, deletable: false }),
        ...(locked && { draggable: false, deletable: false, connectable: false }),
        ariaLabel: node.data.label || shapes[node.type].name,
        data: {
          node, editing: node.id === editingId, finishEditing, onGeometry, lifecycle, connector,
          onTextDraft: shapes[node.type].capabilities.contentSizing ? draftText : undefined,
          onFitText: shapes[node.type].capabilities.contentSizing ? fitText : undefined,
          target: node.id === target?.nodeId ? target : undefined,
          locked,
          lockedContents: !ghostNode && movement.blocked.has(node.id),
          dropTarget: dropTarget === node.id,
        },
        selected: selection.has(node.id) || (textEdit?.created === true && textEdit.draft.id === node.id),
      };
      return reusableCard(previous.get(node.id), built);
    }).filter((node) => ghostIds.has(node.id) || !movement.hidden.has(node.id));
    cardCache.current = next;
    return next;
  }, [assistantRunning, canvasNodes, connector, draftText, dropTarget, editingId, finishEditing, fitText, ghostIds, lifecycle, movement, onGeometry, ranks, selection, target, textEdit]);
  /* eslint-enable react-hooks/refs */

  const edgePreview = connectionPreview?.kind === "reconnect" ? connectionPreview.edge : edgeEditor.preview?.edge;
  const edgePreviewSegments = connectionPreview?.kind === "reconnect" ? connectionPreview.segments : undefined;
  const canvasEdges = useMemo(() => new Map([...diagram.edges, ...(ghost?.edges ?? [])].map((edge) => [edge.id, edge])),
    [diagram.edges, ghost]);
  const visibleCanvasEdges = useMemo(() => {
    const ghostEdges = new Set(ghost?.edges.map(({ id }) => id));
    const list = [...canvasEdges.values()];
    return new Map([...canvasEdges].filter(([, edge]) => ghostEdges.has(edge.id) || !edgeVisuallyHidden(edge, diagram.nodes, list)));
  }, [canvasEdges, diagram.nodes, ghost]);
  // Preview geometry uses the same index as the committed diagram. Routes attached
  // to the preview are recalculated. Obstacle-only routes stay provisional until release.
  /* eslint-disable react-hooks/refs */
  const { edges: routedEdges, anchors } = useMemo(() => {
    routes.bind(diagram.id);
    routes.setPreview(new Set(preview.keys()));
    const next = adaptEdges(
      visibleCanvasEdges,
      canvasNodes, new Set(), new Set(ghost?.edges.map(({ id }) => id)), routes,
    );
    const previousEdges = new Map(routeCache.current.edges.map((edge) => [edge.id, edge]));
    const previousAnchors = new Map(routeCache.current.anchors.map((anchor) => [anchor.id, anchor]));
    const adapted = {
      edges: next.edges.map((edge) => reusableEdge(previousEdges.get(edge.id), edge)),
      anchors: next.anchors.map((anchor) => reusableAnchor(previousAnchors.get(anchor.id), anchor)),
    };
    routeCache.current = adapted;
    return adapted;
  }, [canvasNodes, diagram.id, ghost, preview, routes, visibleCanvasEdges]);
  /* eslint-enable react-hooks/refs */
  const committedEdges = useMemo(() => routedEdges.map((edge) => {
    const selected = selection.has(edge.id);
    return edge.selected === selected ? edge : { ...edge, selected };
  }), [routedEdges, selection]);
  const committedSegments = useMemo(() => new Map(committedEdges.map(({ id, data }) => [id, data?.segments])), [committedEdges]);
  // Keep the React Flow endpoints mounted while a drag changes the drawn path.
  const edges = useMemo(() => edgePreview
    ? committedEdges.map((edge) => edge.id === edgePreview.id
      ? { ...edge, data: {
        ...edgeGeometry(edgePreview, canvasNodes, edgePreviewSegments ?? getEdgeSegments(edgePreview, canvasNodes, canvasEdges)),
        preview: true,
      } } : edge)
    : committedEdges, [canvasEdges, canvasNodes, committedEdges, edgePreview, edgePreviewSegments]);
  const nodes = useMemo(() => [...cards, ...anchors], [cards, anchors]);
  const contextTarget = context?.selection === selection ? context : undefined;
  const toolbarId = contextTarget?.id ?? (selection.size === 1 ? selection.values().next().value : undefined);
  const toolbarNode = toolbarId ? canvasNodes.get(toolbarId) : undefined;
  const toolbarEdge = diagram.edges.find(({ id }) => id === toolbarId);
  const toolbarSegments = edges.find(({ id }) => id === toolbarId)?.data?.segments;
  const selectedCards = [...canvasNodes.values()].filter(({ id }) => selection.has(id));
  const selectedIds = selectedCards.map(({ id }) => id);
  const toolbarSelection = toolbarNode ? { node: toolbarNode }
    : toolbarEdge && toolbarSegments ? { edge: toolbarEdge, segments: toolbarSegments }
    : selectedCards.length ? { cards: selectedCards } : undefined;
  const showContextualToolbar = !assistantRunning && dismissed !== selection && !controlMode && !editingId &&
    !preview.size && !ghost && !viewportMoving && !rightPanning && !spacePressed;

  const onNodesChange: OnNodesChange<FlowNode> = (changes) => {
    const moved = new Map<string, Point>();
    const moving = new Map<string, Point>();
    const selected = [];
    for (const change of changes) {
      if (change.type === "select") selected.push(change);
      if (change.type !== "position" || !change.position || change.dragging === undefined) continue;
      (change.dragging ? moving : moved).set(change.id, change.position);
    }
    if (store.getState().assistantRunning) {
      select(selected);
      return;
    }
    const publishGuides = (guides: readonly AlignmentGuide[]) => {
      setGuides((current) => current.length === 0 && guides.length === 0 ? current : guides);
    };
    const clearMovePreview = () => {
      const ids = [...store.getState().preview.keys()];
      if (ids.length) previewNodes(new Map(ids.map((id) => [id, null])));
      publishGuides([]);
      setDropTarget(undefined);
      dragAssist.current.point = undefined;
    };
    const finishMove = () => {
      if (control.current?.mode === "move") {
        control.current = null;
        setControlMode(undefined);
      }
      dragAssist.current.moveSession = false;
    };
    if (dragAssist.current.cancelled) {
      if (moved.size) {
        dragAssist.current.cancelled = false;
        dragAssist.current.refused = false;
        finishMove();
        clearMovePreview();
      }
      select(selected);
      return;
    }
    const originals = store.getState().diagram.nodes;
    const zoom = flow.getZoom();
    const blocked = (moving.size && moveBlockedByLockedDescendant(originals, moving.keys()))
      || (moved.size > 0 && moveBlockedByLockedDescendant(originals, moved.keys()));
    if (blocked) {
      for (const id of [...moving.keys(), ...moved.keys()]) previewNode(id, null);
      publishGuides([]);
      setDropTarget(undefined);
      if (!dragAssist.current.refused) {
        dragAssist.current.refused = true;
        const source = moving.size ? moving : moved;
        dispatch({ type: "moveNodes", positions: [...source].map(([id, position]) => ({ id, position })) });
      }
      if (moved.size) dragAssist.current.refused = false;
    }
    if (!blocked && moving.size) {
      if (!dragAssist.current.moveSession) {
        dragAssist.current.moveSession = lifecycle.begin({
          mode: "move",
          cancel: () => {
            dragAssist.current.cancelled = true;
            clearMovePreview();
            finishMove();
          },
        });
      }
      const next = previewMove(originals, moving, zoom, dragAssist.current.bypass);
      const updates = new Map<string, { position: Point } | null>();
      for (const [id, position] of next.positions) updates.set(id, { position });
      for (const id of store.getState().preview.keys()) if (!next.positions.has(id)) updates.set(id, null);
      previewNodes(updates);
      publishGuides(next.guides);
    }
    if (!blocked && moved.size) {
      const next = previewMove(originals, moved, zoom, dragAssist.current.bypass);
      const point = dragAssist.current.point;
      const roots = dragRoots(originals, moved.keys());
      const target = point ? dropContainerId(originals, new Set(roots), point, getNodeOrder(store.getState().diagram)) : undefined;
      const parents = point ? roots.flatMap((id) => {
        const current = originals.find((node) => node.id === id)?.parentId ?? null;
        const parentId = target ?? null;
        return current === parentId ? [] : [{ id, parentId }];
      }) : undefined;
      dispatch({
        type: "moveNodes",
        positions: [...next.positions].map(([id, position]) => ({ id, position })),
        ...(parents?.length ? { parents } : {}),
      });
      clearMovePreview();
      finishMove();
    }
    select(selected);
  };
  const onEdgesChange: OnEdgesChange<FlowEdge> = (changes) => select([...changes].filter((change) => change.type === "select"));
  const onDelete: OnDelete<FlowNode, FlowEdge> = ({ nodes, edges }) => {
    dispatch({ type: "removeElements", nodeIds: nodes.map(({ id }) => id), edgeIds: edges.map(({ id }) => id) });
  };

  return (
    <div
      className="diagram-canvas"
      data-tool={tool}
      data-panning={panning}
      data-control={controlMode}
      data-place-tool={canPlace}
      ref={wrapper}
      tabIndex={-1}
      onPointerDownCapture={startPointer}
      onPointerMove={movePointer}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onLostPointerCapture={endPointer}
      onClickCapture={(event) => {
        if (suppressControlClick.current && event.detail > 0) {
          suppressControlClick.current = false;
          if (event.target instanceof Element && event.target.closest(".diagram-canvas-tools")) return;
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onDragOver={(event) => {
        if (isShapeDrop(event)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(event) => {
        if (!isShapeDrop(event)) return;
        event.preventDefault();
        const id = event.dataTransfer.getData(shapeDragType);
        if (isShapeId(id)) placeShape(id, { x: event.clientX, y: event.clientY });
      }}
      onContextMenu={(event) => {
        if (event.target instanceof Element &&
            (event.target === event.currentTarget || event.target.closest(".react-flow__renderer"))) event.preventDefault();
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        zIndexMode="manual"
        onNodesChange={onNodesChange}
        onNodeDrag={(event) => {
          if (store.getState().assistantRunning || !("clientX" in event)) return;
          dragAssist.current.bypass = event.altKey;
          const point = toCanvas({ x: event.clientX, y: event.clientY });
          dragAssist.current.point = point;
          const current = store.getState().diagram;
          const ids = new Set([...store.getState().selection].filter((id) => current.nodes.some((node) => node.id === id)));
          const target = dropContainerId(current.nodes, ids, point, getNodeOrder(current));
          setDropTarget((currentTarget) => currentTarget === target ? currentTarget : target);
        }}
        onEdgesChange={onEdgesChange}
        onPaneClick={(event) => {
          if (canPlace && placementShape && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            const point = { x: event.clientX, y: event.clientY };
            // React Flow clears its previous selection after invoking onPaneClick.
            queueMicrotask(() => placeShape(placementShape, point));
          }
        }}
        onNodeClick={(event, node) => {
          if (!event.shiftKey && !event.metaKey && !event.ctrlKey) selectOnly([node.id]);
        }}
        onNodeDoubleClick={(event, node) => {
          if (event.target instanceof Element && event.target.closest(".diagram-resizer, .diagram-rotator")) return;
          if (panning) return;
          selectOnly([node.id]);
          const domain = store.getState().diagram.nodes.find(({ id }) => id === node.id);
          if (domain) editNode(domain);
        }}
        onEdgeClick={(event, edge) => {
          if (!event.shiftKey && !event.metaKey && !event.ctrlKey) selectOnly([edge.id]);
        }}
        onEdgeDoubleClick={(_, edge) => {
          if (assistantRunning || panning || !diagram.edges.some(({ id }) => id === edge.id)) return;
          selectOnly([edge.id]);
          setLabelEditId(edge.id);
        }}
        onDelete={onDelete}
        defaultViewport={diagram.viewport}
        fitView={fitOnOpen}
        fitViewOptions={openingView}
        onMoveStart={(event) => { if (event) setViewportMoving(true); }}
        onMoveEnd={(_, viewport) => {
          setViewportMoving(false);
          if (!rightDrag.current) saveViewport(viewport);
        }}
        minZoom={inputLimits.zoom.min}
        maxZoom={inputLimits.zoom.max}
        connectionMode={ConnectionMode.Loose}
        connectOnClick={false}
        edgesReconnectable={false}
        panActivationKeyCode={null}
        panOnDrag={controlMode ? false : panning ? [0, 1, 2] : [1, 2]}
        panOnScroll={!controlMode}
        panOnScrollSpeed={1.25}
        panOnScrollMode={PanOnScrollMode.Free}
        zoomOnScroll={false}
        zoomOnPinch={!controlMode}
        zoomOnDoubleClick={false}
        zoomActivationKeyCode={controlMode ? null : ["Control", "Meta"]}
        selectionKeyCode={null}
        multiSelectionKeyCode={["Shift", "Meta", "Control"]}
        selectionOnDrag={!panning && !controlMode && !placementShape}
        paneDragThreshold={3}
        nodesDraggable={!assistantRunning && !panning && !controlMode}
        nodesConnectable={!assistantRunning && !panning && !editingId && (!controlMode || controlMode === "connect")}
        deleteKeyCode={null}
      >
        <Background gap={22} size={1.65} />
        <ViewportPortal>
          <div className="diagram-container-fills" aria-hidden="true">
            {[...order, ...ghostIds].map((id) => {
              const node = canvasNodes.get(id);
              return node && !movement.hidden.has(id) ? (
                <ContainerFill key={id} node={node} className={ghostIds.has(id) ? "diagram-copy-preview" : undefined} />
              ) : null;
            })}
          </div>
        </ViewportPortal>
        <AlignmentGuides guides={guides} />
        {labelEditId && (() => {
          const edge = diagram.edges.find(({ id }) => id === labelEditId);
          if (!edge || assistantRunning) return null;
          return <ConnectionLabelEditor key={edge.id} edge={edge} nodes={canvasNodes}
            segments={routes.read(edge, canvasNodes, canvasEdges)}
            onCancel={() => setLabelEditId(null)}
            onCommit={(label) => {
              setLabelEditId(null);
              if (label !== (edge.data?.label ?? "")) dispatch({ type: "updateEdge", id: edge.id, route: edge.route, label });
            }} />;
        })()}
        {connectionPreview?.kind === "create" &&
          <ConnectionDraft edge={connectionPreview.edge} nodes={canvasNodes} segments={connectionPreview.segments} />}
        {!assistantRunning && !panning && !editingId && (!controlMode || controlMode === "reconnect" || controlMode === "route") &&
          diagram.edges.filter((edge) => selection.has(edge.id) && !edgeVisuallyHidden(edge, diagram.nodes, diagram.edges)).map((edge) =>
            <ConnectionSelectionOverlay key={edge.id} edge={edge} nodes={canvasNodes} segments={committedSegments.get(edge.id) ?? []}
              controller={edgeEditor} connection={connection} />)}
        <Controls className="nowheel" orientation="horizontal" showInteractive={false} position="bottom-left" />
      </ReactFlow>

      {showContextualToolbar && toolbarSelection && (
        <ContextualToolbar key={JSON.stringify([toolbarId, contextTarget?.sequence])}
          canvas={wrapper} nodes={canvasNodes} edges={canvasEdges} dispatch={dispatch}
          selection={toolbarSelection} order={order} selectedIds={selectedIds}
          openLayers={Boolean(contextTarget && toolbarNode)} focusToolbar={(element) => {
            if (contextTarget && focusedContext.current !== contextTarget) {
              element.focus();
              focusedContext.current = contextTarget;
            }
          }} />
      )}

      {diagram.nodes.length === 0 && diagram.edges.length === 0 && !placementShape && !shapePanel && (
        <div className="diagram-empty">
          <div className="diagram-empty-icon" aria-hidden="true"><i /><i /></div>
          <h2>Start with a shape</h2>
          <button className="diagram-primary" disabled={assistantRunning} onClick={() => {
            wrapper.current?.querySelector<HTMLButtonElement>(".diagram-tool-category > button")
              ?.focus({ preventScroll: true });
            setShapePanel("quick");
          }}>Choose a shape</button>
        </div>
      )}

      {layersOpen && <LayersPanel diagram={diagram} selection={selection} dispatch={dispatch}
        readOnly={assistantRunning} select={select} selectOnly={selectOnly} onClose={() => {
          setLayersOpen(false);
          wrapper.current?.querySelector<HTMLButtonElement>("[aria-label='Layers panel']")?.focus();
        }} />}

      <CanvasToolbar readOnly={assistantRunning} tool={tool} panel={shapePanel} onPanelChange={setShapePanel} onClosePanel={closeShapePanel}
        layersOpen={layersOpen} onToggleLayers={() => setLayersOpen((open) => !open)}
        shape={shape} onShapeChange={chooseShape} getRecentShapes={shapePreferences.getRecentShapes}
        onToolChange={(next) => {
          setTool(next);
          setShape(undefined);
          if (shapePanel === "quick") closeShapePanel();
        }}
        historyActions={{ undo: { run: undo, disabled: assistantRunning || !canUndo }, redo: { run: redo, disabled: assistantRunning || !canRedo } }} />
      {assistantRunning && (
        <>
          <div className="diagram-canvas-ai-scrim" aria-hidden="true" />
          <div className="diagram-ai-working" role="status">
            <span className="diagram-ai-working-spinner" aria-hidden="true" />
            <span className="diagram-ai-working-copy">
              <p className="diagram-ai-working-title">{assistantWorkingTitle}</p>
              <p className="diagram-ai-working-description">{assistantWorkingDescription}</p>
            </span>
          </div>
        </>
      )}
    </div>
  );
}
