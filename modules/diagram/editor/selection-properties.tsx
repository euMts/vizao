import type { ReactNode } from "react";
import { inputLimits } from "../../../lib/input-limits";
import { shapeCapabilities } from "../domain/capabilities";
import {
  defaultRectangleStyle, DEFAULT_EDGE_STROKE, DEFAULT_EDGE_STROKE_WIDTH,
  horizontalAlignments, lineStyles, verticalAlignments, type DiagramEdge, type DiagramNode,
} from "../domain/schema";
import { NumberField } from "./number-field";
import { ColorField, PaintFields, PropertyChoices, type IconName } from "./property-controls";
import { RouteFields } from "./route-fields";
import type { EditorState } from "./store";

type Control = {
  id: string;
  label: string;
  icon: IconName;
  swatch?: { color: string; opacity?: number };
} & ({ content: ReactNode } | { action: () => void; pressed?: boolean });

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

export function cardControls(node: DiagramNode, dispatch: EditorState["dispatch"]): Control[][] {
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
      <ThicknessField value={style.borderWidth} onChange={(borderWidth, group) => update({ borderWidth }, group)} />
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
      content: <NumberField label="Font size" value={style.fontSize} {...inputLimits.fontSize} live
        onChange={(fontSize, group) => update({ fontSize }, group)} /> },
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

function ThicknessField({ value, onChange }: { value: number; onChange: (value: number, group?: symbol) => void }) {
  return <NumberField label="Thickness" value={value} min={inputLimits.strokeWidth.editorMin}
    max={inputLimits.strokeWidth.max} live onChange={onChange} />;
}

export function connectionControls(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>, dispatch: EditorState["dispatch"]): Control[][] {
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
        <ThicknessField value={style.strokeWidth ?? DEFAULT_EDGE_STROKE_WIDTH}
          onChange={(strokeWidth, group) => update({ strokeWidth }, group)} />
      </> },
  ], [
    { id: "arrow", label: "Arrow at destination", icon: "arrow", pressed: arrow, action: () => update({ arrowEnd: !arrow }) },
    { id: "reverse", label: "Reverse connection", icon: "reverse", action: () => dispatch({ type: "reverseEdge", id }) },
  ], [
    { id: "route", label: "Route", icon: "route", content: <RouteFields edge={edge} nodes={nodes} edges={edges} dispatch={dispatch} /> },
  ]];
}

