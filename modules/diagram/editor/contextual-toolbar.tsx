import { shapes } from "../domain/shapes";
import { Fragment, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useViewportStore } from "@xyflow/react";
import type { DiagramEdge, DiagramNode, Point } from "../domain/schema";
import { getNodeBounds, getNodeCenter, type Bounds, type Segment } from "../geometry/primitives";
import { routeGrips } from "../geometry/route-editing";
import { resolveEndpoint } from "../geometry/routes";
import { controlMetrics } from "./control-metrics";
import { pathMidpoint, placeToolbar, toolbarInset } from "./contextual-placement";
import { descendantsOf, isContainer, isEffectivelyHidden, isEffectivelyLocked } from "../domain/membership";
import { ArrangeActions } from "./arrange-actions";
import { Icon, IconButton, PropertySeparator } from "./property-controls";
import { cardControls, connectionControls } from "./selection-properties";
import type { EditorState } from "./store";
import { LayerActions } from "./layer-actions";

type Selection =
  | { node: DiagramNode; edge?: never; segments?: never; cards?: never }
  | { node?: never; edge: DiagramEdge; segments: Segment[]; cards?: never }
  | { node?: never; edge?: never; segments?: never; cards: DiagramNode[] };

function pointBounds({ x, y }: Point, margin: number): Bounds {
  return { left: x - margin, right: x + margin, top: y - margin, bottom: y + margin };
}

export function ContextualToolbar({ selection, nodes, edges, canvas, dispatch, focusToolbar, order, selectedIds, openLayers }: {
  selection: Selection;
  nodes: ReadonlyMap<string, DiagramNode>;
  edges: ReadonlyMap<string, DiagramEdge>;
  canvas: RefObject<HTMLDivElement | null>;
  dispatch: EditorState["dispatch"];
  focusToolbar: (button: HTMLButtonElement) => void;
  order: readonly string[];
  selectedIds: readonly string[];
  openLayers: boolean;
}) {
  const { node, edge, segments, cards } = selection;
  const transform = useViewportStore((state) => state.transform);
  const [x, y, zoom] = transform;
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const popup = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string | undefined>(openLayers ? "layers" : undefined);
  const [panelWidth, setPanelWidth] = useState(0);
  const [metrics, setMetrics] = useState<{
    canvas: { width: number; height: number };
    toolbar: { width: number; height: number };
    obstacles: Bounds[];
  }>();

  useLayoutEffect(() => {
    const container = canvas.current;
    const toolbar = root.current;
    if (!container || !toolbar) return;
    const chrome = [...container.querySelectorAll(".diagram-tool-panel, .diagram-tool-popover, .diagram-shape-library, .diagram-layers-panel, .react-flow__controls")];
    const measure = () => {
      const box = container.getBoundingClientRect();
      setMetrics({
        canvas: { width: container.clientWidth, height: container.clientHeight },
        toolbar: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
        obstacles: chrome.map((item) => {
          const { left, top, right, bottom } = item.getBoundingClientRect();
          return { left: left - box.left, right: right - box.left, top: top - box.top, bottom: bottom - box.top };
        }),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const item of [container, toolbar, ...chrome]) observer.observe(item);
    return () => observer.disconnect();
  }, [canvas]);

  useLayoutEffect(() => {
    const first = root.current?.querySelector("button");
    if (metrics && first && !open && !openLayers) focusToolbar(first);
  }, [focusToolbar, metrics, open, openLayers]);

  useLayoutEffect(() => {
    const panel = popup.current;
    if (!open || !panel) return;
    const measure = () => setPanelWidth(panel.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [open]);

  const measured = Boolean(metrics);
  useLayoutEffect(() => {
    if (!measured || !open) return;
    const control = popup.current?.querySelector<HTMLElement>("input, textarea, select, button:not(:disabled)");
    (control ?? popup.current)?.focus({ preventScroll: true });
  }, [measured, open]);

  const project = (point: Point) => ({ x: x + zoom * point.x, y: y + zoom * point.y });
  const obstacles = [...(metrics?.obstacles ?? [])];
  let anchor: Bounds | undefined;
  if (node) {
    const bounds = getNodeBounds(node);
    const from = project({ x: bounds.left, y: bounds.top });
    const to = project({ x: bounds.right, y: bounds.bottom });
    const margin = controlMetrics.connectionHandleOffset + controlMetrics.connectionHandleHitArea / 2;
    anchor = { left: from.x - margin, right: to.x + margin, bottom: to.y + margin, top: from.y - margin };
    if (shapes[node.type].capabilities.rotate) {
      const angle = (node.rotation ?? 0) * Math.PI / 180;
      const center = project(getNodeCenter(node));
      const radius = node.size.height * zoom / 2 + controlMetrics.rotationHandleOffset;
      const grip = pointBounds({ x: center.x + Math.sin(angle) * radius, y: center.y - Math.cos(angle) * radius }, controlMetrics.rotationHitArea / 2 + 6);
      obstacles.push(grip);
      anchor.top = Math.min(anchor.top, grip.top);
    }
    anchor.top -= 6;
  } else if (edge) {
    const from = segments[0]?.start ?? resolveEndpoint(edge.source, nodes)?.point;
    const to = segments.at(-1)?.end ?? resolveEndpoint(edge.target, nodes)?.point;
    const middle = pathMidpoint(segments) ?? from;
    if (middle) anchor = pointBounds(project(middle), controlMetrics.edgeHandleHitArea / 2 + 8);
    if (from && to) obstacles.push(...[from, to, ...routeGrips(edge, segments, from, to).map(({ point }) => point)]
      .map((point) => pointBounds(project(point), controlMetrics.edgeHandleHitArea / 2 + 2)));
  } else if (cards?.length) {
    const bounds = cards.map(getNodeBounds).reduce((a, b) => ({
      left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
      right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom),
    }));
    const from = project({ x: bounds.left, y: bounds.top });
    const to = project({ x: bounds.right, y: bounds.bottom });
    const margin = controlMetrics.rotationHandleOffset + controlMetrics.rotationHitArea / 2 + 6;
    anchor = { left: from.x - margin, right: to.x + margin, top: from.y - margin, bottom: to.y + margin };
  }

  const position = metrics && anchor && placeToolbar(anchor, metrics.canvas, metrics.toolbar, obstacles);
  const groups = node ? cardControls(node, dispatch) : edge ? connectionControls(edge, nodes, edges, dispatch) : [];
  const nodeList = [...nodes.values()];
  const selectedNodes = node ? [node] : cards ?? [];
  if (selectedNodes.length > 1) groups.push([{
    id: "arrange", label: "Align and distribute", icon: "align",
    content: <ArrangeActions nodes={nodeList} ids={selectedIds} dispatch={dispatch} />,
  }]);
  if (selectedNodes.length) {
    const locked = selectedNodes.every((item) => isEffectivelyLocked(nodeList, item.id));
    const hidden = selectedNodes.every((item) => isEffectivelyHidden(nodeList, item.id));
    groups.push([
      { id: "lock", label: locked ? "Unlock" : "Lock", icon: locked ? "unlock" : "lock", pressed: locked,
        action: () => dispatch({ type: "setLocked", ids: selectedNodes.map(({ id }) => id), locked: !locked }) },
      { id: "visibility", label: hidden ? "Show" : "Hide", icon: hidden ? "eye" : "eyeOff", pressed: hidden,
        action: () => dispatch({ type: "setHidden", ids: selectedNodes.map(({ id }) => id), hidden: !hidden }) },
    ]);
  }
  function closeLayers() {
    root.current?.querySelector<HTMLButtonElement>(`[aria-controls="${panelId}"]`)?.focus({ preventScroll: true });
    setOpen(undefined);
  }
  if (node || cards) groups.push([{
    id: "layers", label: "Layers", icon: "layers",
    content: <LayerActions order={order} ids={selectedIds} dispatch={dispatch} onAction={closeLayers} />,
  }]);
  if (node || edge) groups.push([{
    id: "actions",
    label: "More actions",
    icon: "more",
    content: <>
      <button type="button" className="diagram-delete-element"
        disabled={node ? isEffectivelyLocked(nodeList, node.id) : edge
          ? [edge.source, edge.target].some((endpoint) => endpoint.kind === "attached" && isEffectivelyLocked(nodeList, endpoint.nodeId))
          : true}
        onClick={() => {
          dispatch({
            type: "removeElements",
            nodeIds: node ? [node.id] : [],
            edgeIds: edge ? [edge.id] : [],
          });
          canvas.current?.focus({ preventScroll: true });
        }}>
        <Icon name="trash" />
        {node ? (isContainer(node) ? "Delete container" : node.type === "text" ? "Delete text" : "Delete shape") : "Delete connection"}
      </button>
      {node && isContainer(node) && descendantsOf(nodeList, [node.id]).length > 0 && (
        <button type="button" className="diagram-delete-element" disabled={isEffectivelyLocked(nodeList, node.id)}
          onClick={() => {
            dispatch({
              type: "removeElements",
              nodeIds: [node.id, ...descendantsOf(nodeList, [node.id]).map(({ id }) => id)],
              edgeIds: [],
            });
            canvas.current?.focus({ preventScroll: true });
          }}>
          <Icon name="trash" />
          Delete with contents
        </button>
      )}
    </>,
  }]);
  const active = groups.flat().find((control) => control.id === open);
  const panel = active && "content" in active ? active : undefined;
  const above = position ? position.y - toolbarInset - 6 : 0;
  const below = metrics && position ? metrics.canvas.height - position.y - metrics.toolbar.height - toolbarInset - 6 : 0;
  const aboveSelection = position && anchor && metrics && position.y + metrics.toolbar.height <= anchor.top;
  const openAbove = (aboveSelection && above >= 120) || (below < 185 && above > below);
  const panelMaxWidth = Math.max(0, (metrics?.canvas.width ?? 0) - 2 * toolbarInset);
  const panelLeft = metrics && position ? Math.max(toolbarInset, Math.min(
    position.x + (metrics.toolbar.width - panelWidth) / 2, metrics.canvas.width - panelWidth - toolbarInset,
  )) - position.x : 0;

  return (
    <div className="diagram-contextual-toolbar" ref={root}
      style={{ left: position ? position.x : undefined, top: position ? position.y : undefined, visibility: position ? undefined : "hidden" }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => event.stopPropagation()}>
      <div className="diagram-property-strip" role="group" aria-label={node ? (node.type === "text" ? "Text formatting" : "Card formatting") : edge ? "Connection formatting" : "Selected cards"}>
        {groups.map((group, index) => <Fragment key={group[0].id}>
          {index > 0 && <PropertySeparator />}
          {group.map((control) => {
            const popup = "content" in control;
            return <IconButton key={control.id} label={control.label} icon={control.icon} swatch={control.swatch}
              expanded={popup ? open === control.id : undefined}
              controls={popup && open === control.id ? panelId : undefined}
              pressed={popup ? undefined : control.pressed}
              onClick={popup ? () => setOpen(open === control.id ? undefined : control.id) : control.action} />;
          })}
        </Fragment>)}
      </div>
      {panel && <section ref={popup} key={panel.id} id={panelId} tabIndex={-1} role="dialog" aria-label={panel.label}
        data-layer-popover={panel.id === "layers" || undefined}
        onKeyDown={(event) => {
          if (panel.id === "layers" && event.key === "Escape") closeLayers();
        }}
        className="diagram-property-popover"
        style={{ left: panelLeft, maxWidth: panelMaxWidth, maxHeight: Math.max(0, openAbove ? above : below),
          ...(openAbove ? { bottom: "calc(100% + 6px)" } : { top: "calc(100% + 6px)" }) }}>
        {panel.content}
      </section>}
    </div>
  );
}
