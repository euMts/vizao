import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useViewportStore } from "@xyflow/react";
import { inputLimits } from "../../../lib/input-limits";
import { shapeCapabilities } from "../domain/capabilities";
import {
  defaultRectangleStyle, DEFAULT_EDGE_STROKE, DEFAULT_EDGE_STROKE_WIDTH,
  horizontalAlignments, lineStyles, verticalAlignments, type DiagramEdge, type DiagramNode, type Point,
} from "../domain/schema";
import { getNodeBounds, getNodeCenter, type Bounds, type Segment } from "../geometry/primitives";
import { routeGrips } from "../geometry/route-editing";
import { resolveEndpoint } from "../geometry/routes";
import { controlMetrics } from "./control-metrics";
import { pathMidpoint, placeToolbar, toolbarInset } from "./contextual-placement";
import { NumberField } from "./number-field";
import { ColorField, IconButton, PaintFields, PropertyChoices, PropertySeparator, type IconName } from "./property-controls";
import { RouteFields } from "./route-fields";
import type { EditorState } from "./store";

type Control = {
  id: string;
  label: string;
  icon: IconName;
  swatch?: { color: string; opacity?: number };
} & ({ content: ReactNode } | { action: () => void; pressed?: boolean });

type Selection =
  | { node: DiagramNode; edge?: never; segments?: never }
  | { node?: never; edge: DiagramEdge; segments: Segment[] };

const horizontalIcons = { left: "left", center: "centerHorizontal", right: "right" } as const;
const verticalIcons = { top: "top", center: "centerVertical", bottom: "bottom" } as const;

const horizontalChoices = horizontalAlignments.map((value) => ({
  value, icon: horizontalIcons[value],
  label: { left: "Align left", center: "Center horizontally", right: "Align right" }[value],
}));
const verticalChoices = verticalAlignments.map((value) => ({
  value, icon: verticalIcons[value],
  label: { top: "Align top", center: "Center vertically", bottom: "Align bottom" }[value],
}));

function cardControls(node: DiagramNode, dispatch: EditorState["dispatch"]): Control[][] {
  const style = { ...defaultRectangleStyle, ...node.style };
  const capabilities = shapeCapabilities[node.type];
  const { id, size } = node;
  const update = (style: DiagramNode["style"], group?: symbol) => dispatch({ type: "styleNode", id, style }, group);
  const paint: Control[] = [];
  if (capabilities.fill) paint.push({
    id: "fill", label: "Fill", icon: "fill", swatch: { color: style.fill, opacity: style.fillOpacity },
    content: <PaintFields color={style.fill} opacity={style.fillOpacity}
      onColorChange={(fill, group) => update({ fill }, group)}
      onOpacityChange={(fillOpacity, group) => update({ fillOpacity }, group)} />,
  });
  if (capabilities.border) paint.push({
    id: "border", label: "Border", icon: "border", swatch: { color: style.border, opacity: style.borderOpacity },
    content: <PaintFields color={style.border} opacity={style.borderOpacity}
      onColorChange={(border, group) => update({ border }, group)}
      onOpacityChange={(borderOpacity, group) => update({ borderOpacity }, group)}>
      <ThicknessField value={style.borderWidth} onChange={(borderWidth) => update({ borderWidth })} />
    </PaintFields>,
  });
  const text: Control[] = capabilities.text ? [
    { id: "horizontal", label: "Horizontal alignment", icon: horizontalIcons[style.horizontalAlign],
      content: <PropertyChoices label="Horizontal alignment" value={style.horizontalAlign}
        choices={horizontalChoices} onChange={(horizontalAlign) => update({ horizontalAlign })} /> },
    { id: "vertical", label: "Vertical alignment", icon: verticalIcons[style.verticalAlign],
      content: <PropertyChoices label="Vertical alignment" value={style.verticalAlign}
        choices={verticalChoices} onChange={(verticalAlign) => update({ verticalAlign })} /> },
    { id: "font", label: `Font size (${style.fontSize})`, icon: "fontSize",
      content: <NumberField label="Font size" value={style.fontSize} {...inputLimits.fontSize}
        onChange={(fontSize) => update({ fontSize })} /> },
    { id: "text", label: "Text color", icon: "text", swatch: { color: style.textColor },
      content: <ColorField label="Text color" color={style.textColor} onChange={(textColor, group) => update({ textColor }, group)} /> },
  ] : [];
  const card: Control = {
    id: "card", label: "Card details", icon: "size",
    content: <>
      {capabilities.text && <label className="diagram-field">
        Title
        <input key={node.data.label} defaultValue={node.data.label} maxLength={inputLimits.cardTitle.maxLength}
          onBlur={({ currentTarget }) => {
            if (currentTarget.value !== node.data.label) dispatch({ type: "updateNode", id, label: currentTarget.value, style: node.style });
          }}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
      </label>}
      {capabilities.resize && <div className="diagram-fields">
        <NumberField label="Width" value={size.width} min={capabilities.minSize.width} max={inputLimits.dimension.max}
          onChange={(width) => dispatch({ type: "resizeNode", id, size: { ...size, width } })} />
        <NumberField label="Height" value={size.height} min={capabilities.minSize.height} max={inputLimits.dimension.max}
          onChange={(height) => dispatch({ type: "resizeNode", id, size: { ...size, height } })} />
      </div>}
      {capabilities.rotate && <NumberField label="Rotation (degrees)" value={node.rotation ?? 0} {...inputLimits.rotation}
        onChange={(rotation) => dispatch({ type: "rotateNode", id, rotation })} />}
    </>,
  };
  return [paint, text, [card]].filter((group) => group.length);
}

function ThicknessField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return <NumberField label="Thickness" value={value} min={inputLimits.strokeWidth.editorMin}
    max={inputLimits.strokeWidth.max} onChange={onChange} />;
}

function connectionControls(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>, dispatch: EditorState["dispatch"]): Control[][] {
  const { id, style } = edge;
  const line = style.lineStyle ?? "solid";
  const stroke = style.stroke ?? DEFAULT_EDGE_STROKE;
  const arrow = style.arrowEnd ?? true;
  const update = (style: DiagramEdge["style"], group?: symbol) => dispatch({ type: "styleEdge", id, style }, group);
  return [[
    { id: "line", label: "Line style", icon: line, content: <PropertyChoices label="Line style" value={line}
      choices={lineStyles.map((value) => ({ value, icon: value, label: value === "solid" ? "Solid" : "Dashed" }))}
      onChange={(lineStyle) => update({ lineStyle })} /> },
    { id: "stroke", label: "Line color and thickness", icon: "stroke", swatch: { color: stroke },
      content: <>
        <ColorField label="Line color" color={stroke} onChange={(stroke, group) => update({ stroke }, group)} />
        <ThicknessField value={style.strokeWidth ?? DEFAULT_EDGE_STROKE_WIDTH} onChange={(strokeWidth) => update({ strokeWidth })} />
      </> },
  ], [
    { id: "arrow", label: "Arrow at destination", icon: "arrow", pressed: arrow, action: () => update({ arrowEnd: !arrow }) },
    { id: "reverse", label: "Reverse connection", icon: "reverse", action: () => dispatch({ type: "reverseEdge", id }) },
  ], [
    { id: "route", label: "Route", icon: "route", content: <RouteFields edge={edge} nodes={nodes} edges={edges} dispatch={dispatch} /> },
  ]];
}

function pointBounds({ x, y }: Point, margin: number): Bounds {
  return { left: x - margin, right: x + margin, top: y - margin, bottom: y + margin };
}

export function ContextualToolbar({ selection, nodes, edges, canvas, dispatch, focusToolbar }: {
  selection: Selection;
  nodes: ReadonlyMap<string, DiagramNode>;
  edges: ReadonlyMap<string, DiagramEdge>;
  canvas: RefObject<HTMLDivElement | null>;
  dispatch: EditorState["dispatch"];
  focusToolbar: (button: HTMLButtonElement) => void;
}) {
  const { node, edge, segments } = selection;
  const transform = useViewportStore((state) => state.transform);
  const [x, y, zoom] = transform;
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const popup = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string>();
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
    const chrome = [...container.querySelectorAll(".diagram-toolbar, .react-flow__controls")];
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
    if (metrics && first) focusToolbar(first);
  }, [focusToolbar, metrics]);

  useLayoutEffect(() => {
    const panel = popup.current;
    if (!open || !panel) return;
    const measure = () => setPanelWidth(panel.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    panel.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true });
    return () => observer.disconnect();
  }, [open]);

  const project = (point: Point) => ({ x: x + zoom * point.x, y: y + zoom * point.y });
  const obstacles = [...(metrics?.obstacles ?? [])];
  let anchor: Bounds | undefined;
  if (node) {
    const bounds = getNodeBounds(node);
    const from = project({ x: bounds.left, y: bounds.top });
    const to = project({ x: bounds.right, y: bounds.bottom });
    const margin = controlMetrics.connectionHandleOffset + controlMetrics.connectionHandleHitArea / 2;
    anchor = { left: from.x - margin, right: to.x + margin, bottom: to.y + margin, top: from.y - margin };
    if (shapeCapabilities[node.type].rotate) {
      const angle = (node.rotation ?? 0) * Math.PI / 180;
      const center = project(getNodeCenter(node));
      const radius = node.size.height * zoom / 2 + controlMetrics.rotationHandleOffset;
      const grip = pointBounds({ x: center.x + Math.sin(angle) * radius, y: center.y - Math.cos(angle) * radius }, controlMetrics.rotationHitArea / 2 + 6);
      obstacles.push(grip);
      anchor.top = Math.min(anchor.top, grip.top);
    }
    anchor.top -= 6;
  } else {
    const from = segments[0]?.start ?? resolveEndpoint(edge.source, nodes)?.point;
    const to = segments.at(-1)?.end ?? resolveEndpoint(edge.target, nodes)?.point;
    const middle = pathMidpoint(segments) ?? from;
    if (middle) anchor = pointBounds(project(middle), controlMetrics.edgeHandleHitArea / 2 + 8);
    if (from && to) obstacles.push(...[from, to, ...routeGrips(edge, segments, from, to).map(({ point }) => point)]
      .map((point) => pointBounds(project(point), controlMetrics.edgeHandleHitArea / 2 + 2)));
  }

  const position = metrics && anchor && placeToolbar(anchor, metrics.canvas, metrics.toolbar, obstacles);
  const groups = node ? cardControls(node, dispatch) : connectionControls(edge, nodes, edges, dispatch);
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
      <div className="diagram-property-strip" role="group" aria-label={node ? "Card formatting" : "Connection formatting"}>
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
      {panel && <section ref={popup} key={panel.id} id={panelId} role="dialog" aria-label={panel.label}
        className="diagram-property-popover"
        style={{ left: panelLeft, maxWidth: panelMaxWidth, maxHeight: Math.max(0, openAbove ? above : below),
          ...(openAbove ? { bottom: "calc(100% + 6px)" } : { top: "calc(100% + 6px)" }) }}>
        {panel.content}
      </section>}
    </div>
  );
}
