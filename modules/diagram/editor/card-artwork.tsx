import type { CSSProperties, ReactNode } from "react";
import type { DiagramNode } from "../domain/schema";
import { containerTitleHeight } from "../domain/membership";
import { outlinePoints, shapes } from "../domain/shapes";
import type { TextInset } from "../domain/shape-definition";
import { cardPaintCapabilities, detailIconSize, iconCardLayout, iconSize, textLineHeight } from "../geometry/text-layout";
import { ShapeAsset } from "./shape-asset";
import { withFinalTextLine } from "./text-measure";
import "./card-artwork.css";

export function CardArtwork({ node, label, editLabel, children, separateContainerFill }: {
  node: Pick<DiagramNode, "type" | "size" | "style" | "compactTitle">;
  label: string;
  separateContainerFill?: boolean;
  editLabel?: ReactNode;
  children?: ReactNode;
}) {
  const shape = shapes[node.type];
  const capabilities = shape.capabilities;
  const style = { ...shape.style, ...node.style };
  const { width, height } = node.size;
  const icon = shape.renderer === "icon";
  const detail = icon && iconCardLayout(label) === "detail";
  const paint = cardPaintCapabilities(node.type, label);
  const box = shape.rectangularPerimeter && !shape.details.length;
  const contentSized = capabilities.contentSizing;
  const fill = `rgb(from ${style.fill} r g b / ${style.fillOpacity}%)`;
  const border = `rgb(from ${style.border} r g b / ${style.borderOpacity}%)`;
  const shadow = `0 3px 9px color-mix(in srgb, var(--shadow-diagram-color) ${style.fillOpacity}%, transparent)`;
  const frameShadow = [
    paint.border ? `inset 0 0 0 ${style.borderWidth}px ${border}` : "",
    paint.fill ? shadow : "",
  ].filter(Boolean).join(", ");
  const vertical = { top: "start", center: "center", bottom: "end" }[style.verticalAlign];

  return (
    <>
      {!box && <svg className="diagram-shape-outline" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <polygon points={outlinePoints(shape.outline, node.size)} fill={capabilities.fill && !separateContainerFill ? fill : "none"}
          stroke={capabilities.border ? border : "none"} strokeWidth={capabilities.border ? style.borderWidth : 0}
          strokeLinejoin="round" />
        {capabilities.border && shape.details.map((line, index) => (
          <polyline key={index} points={capabilities.container ? `0,${containerTitleHeight(node)} ${width},${containerTitleHeight(node)}` : outlinePoints(line, node.size)} fill="none"
            stroke={border} strokeWidth={style.borderWidth} strokeLinejoin="round" />
        ))}
      </svg>}
      <div className={contentSized ? "diagram-shape-text diagram-text-content" : "diagram-shape-text"} data-renderer={shape.renderer}
        data-layout={detail ? "detail" : undefined} style={{
        ...(capabilities.container && { "--container-title-height": `${containerTitleHeight(node)}px` } as CSSProperties),
        backgroundColor: box && paint.fill ? fill : undefined,
        boxShadow: box && frameShadow ? frameShadow : undefined,
        clipPath: box ? undefined : `polygon(${shape.outline.map(({ x, y }) => `${x * 100}% ${y * 100}%`).join(",")})`,
        ...(!icon && !capabilities.container && textPadding(shape.textInset, node.size)),
        color: style.textColor,
        fontSize: style.fontSize,
        lineHeight: contentSized ? textLineHeight : undefined,
        textAlign: detail ? "start" : style.horizontalAlign,
        alignItems: icon || capabilities.container ? undefined : vertical,
      }} title={label}>
        {icon && shape.asset && <div className="diagram-card-icon" style={detail
          ? { width: detailIconSize(style.fontSize), height: detailIconSize(style.fontSize) }
          : { height: iconSize(node.size) }}><ShapeAsset asset={shape.asset} /></div>}
        {editLabel ?? ((!icon || label) && (
          <div className="diagram-card-text"><span>{withFinalTextLine(label)}</span></div>
        ))}
        {children}
      </div>
    </>
  );
}

// Adds the outline inset to the base padding from card-artwork.css, in canvas units of this card.
function textPadding(inset: TextInset, { width, height }: DiagramNode["size"]): CSSProperties | undefined {
  if (!inset.top && !inset.right && !inset.bottom && !inset.left) return undefined;
  const side = (share: number, length: number) => `calc(1px + min(3%, 7px) + ${share * length}px)`;
  return {
    paddingTop: side(inset.top, height), paddingRight: side(inset.right, width),
    paddingBottom: side(inset.bottom, height), paddingLeft: side(inset.left, width),
  };
}

export function ContainerFill({ node, origin = { x: 0, y: 0 }, className }: {
  node: Pick<DiagramNode, "type" | "size" | "style" | "position">;
  origin?: DiagramNode["position"];
  className?: string;
}) {
  const shape = shapes[node.type];
  if (!shape.capabilities.container) return null;
  const style = { ...shape.style, ...node.style };
  const { width, height } = node.size;
  const position: CSSProperties = { position: "absolute", left: node.position.x - origin.x, top: node.position.y - origin.y };
  return (
    <svg aria-hidden="true" width={width} height={height} style={position} className={className}>
      <polygon points={outlinePoints(shape.outline, node.size)}
        fill={`rgb(from ${style.fill} r g b / ${style.fillOpacity}%)`} />
    </svg>
  );
}
