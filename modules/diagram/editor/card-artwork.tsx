import type { ReactNode } from "react";
import type { DiagramNode } from "../domain/schema";
import { outlinePoints, shapes } from "../domain/shapes";
import { textLineHeight } from "../geometry/text-layout";
import { ShapeAsset } from "./shape-asset";
import { withFinalTextLine } from "./text-measure";
import "./card-artwork.css";

export function CardArtwork({ node, label, editLabel, children }: {
  node: Pick<DiagramNode, "type" | "size" | "style">;
  label: string;
  editLabel?: ReactNode;
  children?: ReactNode;
}) {
  const shape = shapes[node.type];
  const capabilities = shape.capabilities;
  const style = { ...shape.style, ...node.style };
  const { width, height } = node.size;
  const icon = shape.renderer === "icon";
  const box = shape.rectangularPerimeter && !shape.details.length;
  const contentSized = capabilities.contentSizing;
  const fill = `rgb(from ${style.fill} r g b / ${style.fillOpacity}%)`;
  const border = `rgb(from ${style.border} r g b / ${style.borderOpacity}%)`;
  const shadow = `0 3px 9px color-mix(in srgb, var(--shadow-diagram-color) ${style.fillOpacity}%, transparent)`;
  const frameShadow = [
    capabilities.border ? `inset 0 0 0 ${style.borderWidth}px ${border}` : "",
    capabilities.fill ? shadow : "",
  ].filter(Boolean).join(", ");
  const vertical = { top: "start", center: "center", bottom: "end" }[style.verticalAlign];

  return (
    <>
      {!box && <svg className="diagram-shape-outline" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <polygon points={outlinePoints(shape.outline, node.size)} fill={capabilities.fill ? fill : "none"}
          stroke={capabilities.border ? border : "none"} strokeWidth={capabilities.border ? style.borderWidth : 0}
          strokeLinejoin="round" />
        {capabilities.border && shape.details.map((line, index) => (
          <polyline key={index} points={outlinePoints(line, node.size)} fill="none"
            stroke={border} strokeWidth={style.borderWidth} strokeLinejoin="round" />
        ))}
      </svg>}
      <div className={contentSized ? "diagram-shape-text diagram-text-content" : "diagram-shape-text"} data-renderer={shape.renderer} style={{
        backgroundColor: box && capabilities.fill ? fill : undefined,
        boxShadow: box && frameShadow ? frameShadow : undefined,
        clipPath: box ? undefined : `polygon(${shape.outline.map(({ x, y }) => `${x * 100}% ${y * 100}%`).join(",")})`,
        color: style.textColor,
        fontSize: style.fontSize,
        lineHeight: contentSized ? textLineHeight : undefined,
        textAlign: style.horizontalAlign,
        alignItems: icon ? undefined : vertical,
      }} title={label}>
        {icon && shape.asset && <div className="diagram-card-icon"><ShapeAsset asset={shape.asset} /></div>}
        {editLabel ?? ((!icon || label) && (
          <div className="diagram-card-text"><span>{withFinalTextLine(label)}</span></div>
        ))}
        {children}
      </div>
    </>
  );
}
